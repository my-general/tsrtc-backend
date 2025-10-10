// tsrtc-backend/index.js

require('dotenv').config();
const express = require('express');
const { Pool } = require('pg');
const Razorpay = require('razorpay');
const cors = require('cors');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3001;

const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
});

const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: process.env.DB_PORT,
});

app.use(express.json());
app.use(cors());

// GET all stops for a specific route
app.get('/api/routes/:routeId/stops', async (req, res) => {
  const { routeId } = req.params;
  try {
    const query = `
      SELECT s.stop_name, rs.stop_sequence
      FROM Stops s
      JOIN Route_Stops rs ON s.stop_id = rs.stop_id
      WHERE rs.route_id = $1
      ORDER BY rs.stop_sequence;
    `;
    const { rows } = await pool.query(query, [routeId]);
    if (rows.length === 0) {
        return res.status(404).json({ error: 'Route not found or has no stops.' });
    }
    res.json(rows);
  } catch (err) {
    console.error('Error executing query', err.stack);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});
// tsrtc-backend/index.js

// --- NEW ENDPOINT TO GET ALL AVAILABLE ROUTES ---
app.get('/api/routes', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT route_id, route_name FROM Routes ORDER BY route_id');
    res.json(rows);
  } catch (err) {
    console.error('Error fetching routes', err.stack);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});
// POST to create a new payment order with DYNAMIC FARE CALCULATION
app.post('/api/orders', async (req, res) => {
    try {
        const { routeId, fromStopName, toStopName } = req.body;

        // 1. Find the stop sequences
        const sequenceQuery = `
            SELECT stop_sequence FROM Route_Stops
            WHERE route_id = $1 AND stop_id = (SELECT stop_id FROM Stops WHERE stop_name = $2)
        `;
        const fromRes = await pool.query(sequenceQuery, [routeId, fromStopName]);
        const toRes = await pool.query(sequenceQuery, [routeId, toStopName]);

        if (fromRes.rows.length === 0 || toRes.rows.length === 0) {
            return res.status(404).json({ error: 'One or both stops not found on this route.' });
        }

        const fromSequence = fromRes.rows[0].stop_sequence;
        const toSequence = toRes.rows[0].stop_sequence;

        // 2. Calculate fare dynamically based on stages traveled
        const stagesTraveled = Math.abs(toSequence - fromSequence);

        const calculateFare = (stages) => {
            if (stages <= 2) return 10.00;
            if (stages <= 4) return 15.00;
            if (stages <= 6) return 25.00;
            return 35.00; // For any journey longer than 6 stages
        };

        const fareAmount = calculateFare(stagesTraveled);

        if (!fareAmount || fareAmount <= 0) {
            return res.status(400).json({ error: 'Could not calculate a valid fare for this journey.' });
        }

        // 3. Create a Razorpay order
        const options = {
            amount: fareAmount * 100, // Amount in paise
            currency: "INR",
            receipt: `receipt_TSRTC_${new Date().getTime()}`
        };

        const order = await razorpay.orders.create(options);
        res.json(order);

    } catch (err) {
        console.error('Error creating order:', err);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

// POST to verify a payment
app.post('/api/payment/verify', async (req, res) => {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    
    const body = razorpay_order_id + "|" + razorpay_payment_id;

    const expectedSignature = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
        .update(body.toString())
        .digest('hex');

    if (expectedSignature === razorpay_signature) {
        console.log('Payment verified successfully');
        
        const paymentDetails = await razorpay.payments.fetch(razorpay_payment_id);
        const { amount } = paymentDetails;
        
        const query = `
            INSERT INTO Tickets (order_id, payment_id, signature, amount, status)
            VALUES ($1, $2, $3, $4, $5)
            RETURNING ticket_id, amount, created_at;
        `;
        
        const ticketResult = await pool.query(query, [razorpay_order_id, razorpay_payment_id, razorpay_signature, amount / 100, 'success']);

        res.json({ status: 'success', ticket: ticketResult.rows[0] });
    } else {
        console.log('Payment verification failed');
        res.status(400).json({ status: 'failure' });
    }
});

app.get('/', (req, res) => {
  res.send('✅ TSRTC Backend is running.');
});

app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
});
