const express = require('express');
const router = express.Router();
const {
  crearPreferenciaMercadoPago,
  confirmarPagoMercadoPago
} = require('../controllers/pago.controller');
const verificarToken = require('../middleware/auth.middleware');

/**
 * @swagger
 * /api/pagos/crear-preferencia:
 *   post:
 *     summary: Crear pedido pendiente y generar preferencia Checkout Pro de Mercado Pago
 *     tags: [Pagos]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       201: { description: "Preferencia creada con initPoint de Mercado Pago" }
 *       409: { description: "Stock insuficiente" }
 * /api/pagos/confirmar:
 *   post:
 *     summary: Verificar estado del pago en Mercado Pago y marcar pedido como pagado
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               numeroPedido:
 *                 type: string
 *                 example: "PED-0001"
 *     tags: [Pagos]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: "Estado del pago verificado" }
 */
router.post('/crear-preferencia', verificarToken, crearPreferenciaMercadoPago);
router.post('/confirmar', verificarToken, confirmarPagoMercadoPago);

module.exports = router;
