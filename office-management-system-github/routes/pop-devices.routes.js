'use strict';

const express = require('express');
const router = express.Router();

const popService = require('../services/pop-inventory.service');
const { asyncHandler, authenticateToken } = require('../middleware/auth');

router.use(authenticateToken);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const result = await popService.handleGetPopDevices(req.query || {}, req.user);
    res.status(result.status).json(result.payload);
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const result = await popService.handlePostPopDevices(req.body || {}, req.user);
    res.status(result.status).json(result.payload);
  })
);

module.exports = router;
