const express = require('express');
const { createReview, getMyReviews } = require('../controllers/reviewController');
const { protect } = require('../middleware/authMiddleware');
const sanitizeInput = require("../middleware/sanitizeInput");

const router = express.Router();
router.use(sanitizeInput);

router.post('/', protect, createReview);
router.get('/my', protect, getMyReviews);

module.exports = router;
