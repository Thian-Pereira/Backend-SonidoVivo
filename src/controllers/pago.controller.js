const { MercadoPagoConfig, Preference, Payment } = require('mercadopago');
const pool = require('../db');

const obtenerClienteMP = () => {
  if (!process.env.MP_ACCESS_TOKEN) {
    throw { status: 500, message: 'Falta configurar MP_ACCESS_TOKEN en el servidor' };
  }
  return new MercadoPagoConfig({
    accessToken: process.env.MP_ACCESS_TOKEN
  });
};

const obtenerFrontendUrl = (req) => {
  if (req.body?.frontendUrl) {
    return String(req.body.frontendUrl).replace(/\/$/, '');
  }
  if (req.headers.origin) {
    return req.headers.origin.replace(/\/$/, '');
  }
  if (req.headers.referer) {
    try {
      return new URL(req.headers.referer).origin;
    } catch {
      // ignora referer inválido
    }
  }
  return (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
};

const esHttpsPublico = (urlStr) => {
  try {
    const parsed = new URL(urlStr);
    return parsed.protocol === 'https:' && parsed.hostname !== 'localhost';
  } catch {
    return false;
  }
};

const buscarPagoPorReferenciaExterna = async (numeroPedido) => {
  const url = `https://api.mercadopago.com/v1/payments/search?sort=date_created&criteria=desc&external_reference=${encodeURIComponent(numeroPedido)}`;
  const resp = await fetch(url, {
    headers: {
      Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}`
    }
  });
  if (!resp.ok) return null;
  const data = await resp.json();
  const resultados = Array.isArray(data.results) ? data.results : [];
  return resultados.find((p) => p.status === 'approved') || resultados[0] || null;
};

const formatearPedido = (p, productos = []) => ({
  id: p.id,
  numeroPedido: p.numero_pedido,
  fecha: p.fecha,
  usuarioId: p.usuario_id,
  usuarioEmail: p.usuario_email,
  cliente: {
    nombre: p.cliente_nombre,
    apellido: '',
    correo: p.usuario_email,
    telefono: p.cliente_telefono
  },
  tipoEntrega: p.tipo_entrega,
  direccion: p.direccion,
  metodoPago: p.metodo_pago,
  estadoPago: p.estado_pago,
  codigoSeguimiento: p.codigo_seguimiento || '',
  subtotal: p.subtotal,
  costoDespacho: p.costo_despacho,
  total: p.total,
  estado: p.estado,
  productos
});

const crearPreferenciaMercadoPago = async (req, res) => {
  const usuarioId = req.usuario.id || req.usuario.sub;
  const usuarioEmail = req.usuario.email || req.usuario.correo;
  const { numeroPedido, cliente, tipoEntrega, direccion, productos } = req.body;

  if (!Array.isArray(productos) || productos.length === 0) {
    return res.status(400).json({ mensaje: 'El pedido debe incluir al menos un producto' });
  }

  const entrega = tipoEntrega === 'despacho' ? 'despacho' : 'retiro';
  if (entrega === 'despacho' && !String(direccion || '').trim()) {
    return res.status(400).json({ mensaje: 'Ingresa una dirección válida para el despacho' });
  }

  const client = await pool.connect();
  try {
    const mpClient = obtenerClienteMP();
    await client.query('BEGIN');

    let subtotal = 0;
    const detalles = [];
    const mpItems = [];

    for (const item of productos) {
      const prodId = item.id || item.productoId || item.instrumento_id;
      const { rows } = await client.query(
        'SELECT id, nombre, precio, stock, en_oferta, descuento FROM productos WHERE id = $1 FOR UPDATE',
        [prodId]
      );
      const prod = rows[0];
      if (!prod) throw { status: 404, message: `Producto ID ${prodId} no encontrado` };

      const cantidad = Number(item.cantidad) || 1;
      if (prod.stock < cantidad) {
        throw {
          status: 409,
          message: `Stock insuficiente para ${prod.nombre} (disponible: ${prod.stock})`
        };
      }

      const precioFinal = prod.en_oferta
        ? Math.round(prod.precio * (1 - prod.descuento / 100))
        : Math.round(Number(prod.precio));

      await client.query('UPDATE productos SET stock = stock - $1 WHERE id = $2', [cantidad, prod.id]);

      const subItem = precioFinal * cantidad;
      subtotal += subItem;

      detalles.push({
        productoId: prod.id,
        nombre: prod.nombre,
        precio: precioFinal,
        cantidad,
        subtotal: subItem
      });

      mpItems.push({
        id: String(prod.id),
        title: prod.nombre,
        quantity: cantidad,
        unit_price: precioFinal,
        currency_id: 'CLP'
      });
    }

    const costoDespacho = entrega === 'despacho' ? Math.round(subtotal * 0.1) : 0;
    if (costoDespacho > 0) {
      mpItems.push({
        id: 'DESPACHO',
        title: 'Costo de despacho a domicilio',
        quantity: 1,
        unit_price: costoDespacho,
        currency_id: 'CLP'
      });
    }

    const nombreCliente = `${cliente?.nombre || ''} ${cliente?.apellido || ''}`.trim() || usuarioEmail;
    const numPedido = numeroPedido || `SV-${Date.now()}`;
    const total = subtotal + costoDespacho;

    const resPedido = await client.query(
      `INSERT INTO pedidos (
        numero_pedido, usuario_id, usuario_email, cliente_nombre, cliente_telefono,
        tipo_entrega, direccion, metodo_pago, estado_pago, subtotal, costo_despacho, total, estado
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'Mercado Pago', 'Pago pendiente', $8, $9, $10, 'En preparación')
      RETURNING *`,
      [
        numPedido,
        usuarioId,
        usuarioEmail,
        nombreCliente,
        cliente?.telefono || '',
        entrega,
        entrega === 'despacho' ? String(direccion).trim() : '',
        subtotal,
        costoDespacho,
        total
      ]
    );

    const pedidoCreado = resPedido.rows[0];
    for (const det of detalles) {
      await client.query(
        `INSERT INTO detalles_pedido (pedido_id, producto_id, nombre, precio, cantidad, subtotal)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [pedidoCreado.id, det.productoId, det.nombre, det.precio, det.cantidad, det.subtotal]
      );
    }

    const frontendUrl = obtenerFrontendUrl(req);
    const urlComprobante = `${frontendUrl}/comprobante/${encodeURIComponent(numPedido)}`;

    const preferenceBody = {
      items: mpItems,
      payer: {
        email: cliente?.correo || usuarioEmail
      },
      back_urls: {
        success: urlComprobante,
        failure: urlComprobante,
        pending: urlComprobante
      },
      external_reference: numPedido,
      statement_descriptor: 'SONIDO VIVO'
    };

    if (esHttpsPublico(frontendUrl)) {
      preferenceBody.auto_return = 'approved';
    }

    const preference = new Preference(mpClient);
    const mpResponse = await preference.create({ body: preferenceBody });

    await client.query('COMMIT');

    res.status(201).json({
      pedido: formatearPedido(pedidoCreado, detalles),
      preferenceId: mpResponse.id,
      initPoint: mpResponse.init_point
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error Mercado Pago crear-preferencia:', error);
    res.status(error.status || 500).json({
      mensaje: error.message || 'No se pudo iniciar el pago con Mercado Pago'
    });
  } finally {
    client.release();
  }
};

const confirmarPagoMercadoPago = async (req, res) => {
  const { numeroPedido, paymentId, status } = req.body || {};

  if (!numeroPedido) {
    return res.status(400).json({ mensaje: 'Falta el número de pedido' });
  }

  try {
    const { rows } = await pool.query(
      'SELECT * FROM pedidos WHERE numero_pedido = $1 OR id::text = $1',
      [numeroPedido]
    );
    if (rows.length === 0) {
      return res.status(404).json({ mensaje: 'Pedido no encontrado' });
    }

    let pedido = rows[0];
    const usuarioId = req.usuario.id || req.usuario.sub;
    const esStaff = ['ADMIN', 'VENDEDOR'].includes(req.usuario.rol);

    if (!esStaff && Number(pedido.usuario_id) !== Number(usuarioId)) {
      return res.status(403).json({ mensaje: 'No tienes permiso para confirmar este pedido' });
    }

    let mpStatus = status || null;
    let mpPaymentId = paymentId && paymentId !== 'null' && paymentId !== 'undefined' ? String(paymentId) : null;

    if (pedido.estado_pago !== 'Pago realizado') {
      const mpClient = obtenerClienteMP();
      let paymentInfo = null;

      if (mpPaymentId) {
        const paymentClient = new Payment(mpClient);
        paymentInfo = await paymentClient.get({ id: mpPaymentId });
      } else {
        paymentInfo = await buscarPagoPorReferenciaExterna(pedido.numero_pedido);
      }

      if (paymentInfo) {
        mpStatus = paymentInfo.status;
        mpPaymentId = paymentInfo.id ? String(paymentInfo.id) : mpPaymentId;

        if (paymentInfo.status === 'approved') {
          const updated = await pool.query(
            `UPDATE pedidos
             SET estado_pago = 'Pago realizado'
             WHERE id = $1
             RETURNING *`,
            [pedido.id]
          );
          pedido = updated.rows[0];
        }
      }
    }

    const { rows: prods } = await pool.query(
      'SELECT producto_id AS "productoId", nombre, precio, cantidad, subtotal FROM detalles_pedido WHERE pedido_id = $1',
      [pedido.id]
    );

    res.json({
      pedido: formatearPedido(pedido, prods),
      mpStatus,
      paymentId: mpPaymentId
    });
  } catch (error) {
    console.error('Error Mercado Pago confirmar:', error);
    res.status(error.status || 500).json({
      mensaje: error.message || 'Error al verificar el pago con Mercado Pago'
    });
  }
};

module.exports = { crearPreferenciaMercadoPago, confirmarPagoMercadoPago };