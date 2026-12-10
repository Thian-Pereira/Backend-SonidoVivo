const express = require('express');
const router = express.Router();
const pool = require('../db');
const {
  crearPedido,
  listarPedidos,
  obtenerPedidoPorNumero,
  actualizarPedido
} = require('../controllers/pedido.controller');
const verificarToken = require('../middleware/auth.middleware');
const verificarRol = require('../middleware/roles.middleware');

const eliminarPedido = async (req, res) => {
  const { numeroPedido } = req.params;
  try {
    const { rowCount } = await pool.query(
      'DELETE FROM pedidos WHERE numero_pedido = $1 OR id::text = $1',
      [numeroPedido]
    );
    if (rowCount === 0) return res.status(404).json({ mensaje: 'Pedido no encontrado' });
    res.status(204).send();
  } catch {
    res.status(500).json({ mensaje: 'Error al eliminar pedido' });
  }
};

/**
 * @swagger
 * /api/pedidos:
 *   get:
 *     summary: Listar pedidos (propios para CLIENTE, todos para ADMIN y VENDEDOR)
 *     tags: [Pedidos]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: "Lista de pedidos" }
 *       401: { description: "No autenticado" }
 *   post:
 *     summary: Crear pedido, validar stock y descontar inventario
 *     tags: [Pedidos]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           example: { "tipoEntrega": "retiro", "metodoPago": "Transferencia", "productos": [{ "id": 1, "cantidad": 1 }] }
 *     responses:
 *       201: { description: "Pedido creado y comprobante generado" }
 *       400: { description: "Datos de pedido inválidos" }
 *       409: { description: "Stock insuficiente" }
 * /api/pedidos/{numeroPedido}:
 *   get:
 *     summary: Obtener comprobante y detalle de un pedido por número o ID
 *     tags: [Pedidos]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: numeroPedido
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: "Detalle del pedido" }
 *       403: { description: "Acceso denegado a pedido ajeno" }
 *       404: { description: "Pedido no encontrado" }
 *   patch:
 *     summary: Actualizar estado, pago o código de seguimiento (ADMIN o VENDEDOR)
 *     tags: [Pedidos]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: numeroPedido
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           example: { "estado": "Despachado", "estadoPago": "Pago realizado", "codigoSeguimiento": "STX-998811" }
 *     responses:
 *       200: { description: "Pedido actualizado" }
 *       403: { description: "Sin permisos suficientes" }
 *       404: { description: "Pedido no encontrado" }
 *   delete:
 *     summary: Eliminar un pedido por ID o número (ADMIN)
 *     tags: [Pedidos]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: numeroPedido
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       204: { description: "Pedido eliminado" }
 */
router.get('/', verificarToken, listarPedidos);
router.get('/:numeroPedido', verificarToken, obtenerPedidoPorNumero);
router.post('/', verificarToken, crearPedido);
router.patch('/:numeroPedido', verificarToken, verificarRol('ADMIN', 'VENDEDOR'), actualizarPedido);
router.delete('/:numeroPedido', verificarToken, verificarRol('ADMIN'), eliminarPedido);

module.exports = router;