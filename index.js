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

// GET all routes
app.get('/api/routes', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT route_id, route_name FROM Routes ORDER BY route_id');
    res.json(rows);
  } catch (err) {
    console.error('Error fetching routes', err.stack);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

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

// GET fare between two stops
app.get('/api/routes/:routeId/fare', async (req, res) => {
  const { routeId } = req.params;
  const { fromStop, toStop } = req.query;

  try {
    // First verify route exists
    const routeCheck = await pool.query('SELECT route_id FROM Routes WHERE route_id = $1', [routeId]);
    if (routeCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Route not found' });
    }

    // Get stop sequences
    const sequenceQuery = `
      SELECT 
        (SELECT stop_sequence FROM Route_Stops rs 
         JOIN Stops s ON rs.stop_id = s.stop_id 
         WHERE rs.route_id = $1 AND s.stop_name = $2) as from_sequence,
        (SELECT stop_sequence FROM Route_Stops rs 
         JOIN Stops s ON rs.stop_id = s.stop_id 
         WHERE rs.route_id = $1 AND s.stop_name = $3) as to_sequence
    `;
    
    const sequenceResult = await pool.query(sequenceQuery, [routeId, fromStop, toStop]);
    
    if (!sequenceResult.rows[0].from_sequence || !sequenceResult.rows[0].to_sequence) {
      return res.status(404).json({ error: 'One or both stops not found on this route' });
    }

    let fromSequence = sequenceResult.rows[0].from_sequence;
    let toSequence = sequenceResult.rows[0].to_sequence;

    // Ensure from_sequence is less than to_sequence for fare lookup
    if (fromSequence > toSequence) {
      [fromSequence, toSequence] = [toSequence, fromSequence];
    }

    // Get fare from database
    const fareQuery = `
      SELECT fare_amount 
      FROM Fares 
      WHERE route_id = $1 AND from_sequence = $2 AND to_sequence = $3
    `;
    
    const fareResult = await pool.query(fareQuery, [routeId, fromSequence, toSequence]);

    if (fareResult.rows.length === 0) {
      return res.status(404).json({ error: 'Fare not found for this journey' });
    }

    res.json({ 
      route_id: routeId,
      from_stop: fromStop,
      to_stop: toStop,
      fare_amount: parseFloat(fareResult.rows[0].fare_amount)
    });

  } catch (err) {
    console.error('Error calculating fare:', err.stack);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// POST to create a new payment order with DATABASE FARE CALCULATION
app.post('/api/orders', async (req, res) => {
    try {
        const { routeId, fromStopName, toStopName, passengerName = 'Passenger' } = req.body;

        if (!routeId || !fromStopName || !toStopName) {
            return res.status(400).json({ error: 'Missing required fields: routeId, fromStopName, toStopName' });
        }

        // 1. Verify route exists
        const routeCheck = await pool.query('SELECT route_id FROM Routes WHERE route_id = $1', [routeId]);
        if (routeCheck.rows.length === 0) {
            return res.status(404).json({ error: 'Route not found' });
        }

        // 2. Get stop sequences and calculate fare using database function
        const fareQuery = `
            SELECT calculate_fare($1, $2, $3) as fare_amount
        `;
        
        const fareResult = await pool.query(fareQuery, [routeId, fromStopName, toStopName]);
        
        if (!fareResult.rows[0].fare_amount) {
            return res.status(404).json({ 
                error: 'Could not calculate fare. Please check if both stops exist on this route.' 
            });
        }

        const fareAmount = parseFloat(fareResult.rows[0].fare_amount);

        if (fareAmount <= 0) {
            return res.status(400).json({ error: 'Invalid fare amount calculated' });
        }

        // 3. Create a Razorpay order
        const options = {
            amount: Math.round(fareAmount * 100), // Amount in paise (rounded to avoid decimal issues)
            currency: "INR",
            receipt: `receipt_${routeId}_${new Date().getTime()}`,
            notes: {
                route_id: routeId,
                from_stop: fromStopName,
                to_stop: toStopName,
                passenger_name: passengerName
            }
        };

        const order = await razorpay.orders.create(options);
        
        // Include fare details in response
        res.json({
            ...order,
            fare_details: {
                route_id: routeId,
                from_stop: fromStopName,
                to_stop: toStopName,
                fare_amount: fareAmount,
                passenger_name: passengerName
            }
        });

    } catch (err) {
        console.error('Error creating order:', err);
        if (err.error && err.error.description) {
            return res.status(400).json({ error: `Razorpay error: ${err.error.description}` });
        }
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

// POST to verify a payment and store ticket with COMPLETE DETAILS
app.post('/api/payment/verify', async (req, res) => {
    try {
        const { 
            razorpay_order_id, 
            razorpay_payment_id, 
            razorpay_signature,
            routeId,
            fromStop,
            toStop,
            passengerName = 'Passenger'
        } = req.body;

        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
            return res.status(400).json({ error: 'Missing payment verification data' });
        }

        const body = razorpay_order_id + "|" + razorpay_payment_id;
        const expectedSignature = crypto
            .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
            .update(body.toString())
            .digest('hex');

        if (expectedSignature === razorpay_signature) {
            console.log('Payment verified successfully');
            
            // Fetch payment details from Razorpay
            const paymentDetails = await razorpay.payments.fetch(razorpay_payment_id);
            const amount = paymentDetails.amount / 100; // Convert from paise to rupees
            
            // Store complete ticket information in database
            const query = `
                INSERT INTO Tickets (
                    order_id, 
                    payment_id, 
                    signature, 
                    amount, 
                    status, 
                    route_id, 
                    from_stop, 
                    to_stop, 
                    passenger_name
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                RETURNING ticket_id, order_id, amount, route_id, from_stop, to_stop, passenger_name, created_at;
            `;
            
            const ticketResult = await pool.query(query, [
                razorpay_order_id, 
                razorpay_payment_id, 
                razorpay_signature, 
                amount, 
                'confirmed',
                routeId,
                fromStop,
                toStop,
                passengerName
            ]);

            res.json({ 
                status: 'success', 
                message: 'Payment verified and ticket created successfully',
                ticket: ticketResult.rows[0] 
            });
        } else {
            console.log('Payment verification failed');
            res.status(400).json({ 
                status: 'failure', 
                error: 'Payment signature verification failed' 
            });
        }
    } catch (err) {
        console.error('Error verifying payment:', err);
        res.status(500).json({ error: 'Internal Server Error during payment verification' });
    }
});

// GET ticket details by ticket ID
app.get('/api/tickets/:ticketId', async (req, res) => {
    const { ticketId } = req.params;
    
    try {
        const query = `
            SELECT ticket_id, order_id, amount, status, route_id, from_stop, to_stop, passenger_name, created_at
            FROM Tickets 
            WHERE ticket_id = $1
        `;
        
        const { rows } = await pool.query(query, [ticketId]);
        
        if (rows.length === 0) {
            return res.status(404).json({ error: 'Ticket not found' });
        }
        
        res.json(rows[0]);
    } catch (err) {
        console.error('Error fetching ticket:', err.stack);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

// Health check endpoint
app.get('/health', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({ 
            status: 'OK', 
            database: 'Connected',
            timestamp: new Date().toISOString()
        });
    } catch (err) {
        res.status(500).json({ 
            status: 'Error', 
            database: 'Disconnected',
            error: err.message 
        });
    }
});

app.get('/', (req, res) => {
  res.send('✅ TSRTC Backend is running.');
});

app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
});
