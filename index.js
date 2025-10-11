require('dotenv').config();
const express = require('express');
const { Pool } = require('pg');
const Razorpay = require('razorpay');
const cors = require('cors');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3001;

// Database configuration
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

// Test database connection
async function initializeDatabase() {
  try {
    const client = await pool.connect();
    console.log('✅ Database connected successfully');
    
    // Test if our tables and data exist
    const routesCount = await client.query('SELECT COUNT(*) FROM routes');
    const stopsCount = await client.query('SELECT COUNT(*) FROM stops');
    const routeStopsCount = await client.query('SELECT COUNT(*) FROM route_stops');
    
    console.log('📊 Database Stats:');
    console.log('   Routes:', routesCount.rows[0].count);
    console.log('   Stops:', stopsCount.rows[0].count);
    console.log('   Route Stops:', routeStopsCount.rows[0].count);
    
    client.release();
  } catch (err) {
    console.error('❌ Database connection failed:', err.message);
  }
}

initializeDatabase();

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

app.use(express.json());
app.use(cors());

// ========== DEBUG ENDPOINTS ========== //

// Comprehensive database debug endpoint
app.get('/api/debug/database', async (req, res) => {
  try {
    const client = await pool.connect();
    
    // 1. Check all routes
    const routes = await client.query('SELECT route_id, route_name FROM routes ORDER BY route_id');
    
    // 2. Check all stops
    const stops = await client.query('SELECT stop_id, stop_name FROM stops ORDER BY stop_id');
    
    // 3. Check route_stops relationships
    const routeStops = await client.query(`
      SELECT rs.route_id, rs.stop_id, rs.stop_sequence, s.stop_name
      FROM route_stops rs
      JOIN stops s ON rs.stop_id = s.stop_id
      ORDER BY rs.route_id, rs.stop_sequence
    `);
    
    // 4. Check for routes without stops
    const routesWithoutStops = await client.query(`
      SELECT r.route_id, r.route_name
      FROM routes r
      LEFT JOIN route_stops rs ON r.route_id = rs.route_id
      WHERE rs.route_stop_id IS NULL
    `);
    
    client.release();

    res.json({
      status: 'success',
      routes: routes.rows,
      stops: stops.rows,
      route_stops: routeStops.rows,
      issues: {
        routes_without_stops: routesWithoutStops.rows,
        total_routes: routes.rows.length,
        total_stops: stops.rows.length,
        total_route_stops: routeStops.rows.length
      }
    });
  } catch (err) {
    console.error('Debug database error:', err);
    res.status(500).json({
      status: 'error',
      error: err.message
    });
  }
});

// Check specific route in detail
app.get('/api/debug/route/:routeId', async (req, res) => {
  const { routeId } = req.params;
  
  try {
    const client = await pool.connect();
    
    // Check if route exists
    const route = await client.query('SELECT * FROM routes WHERE route_id = $1', [routeId]);
    
    if (route.rows.length === 0) {
      client.release();
      return res.status(404).json({
        error: `Route '${routeId}' not found in database`,
        available_routes: await getAllRoutes()
      });
    }
    
    // Get stops for this route
    const stops = await client.query(`
      SELECT s.stop_name, rs.stop_sequence
      FROM route_stops rs
      JOIN stops s ON rs.stop_id = s.stop_id
      WHERE rs.route_id = $1
      ORDER BY rs.stop_sequence
    `, [routeId]);
    
    client.release();

    res.json({
      route: route.rows[0],
      stops: stops.rows,
      stop_count: stops.rows.length,
      has_stops: stops.rows.length > 0
    });
  } catch (err) {
    console.error('Debug route error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Helper function to get all routes
async function getAllRoutes() {
  try {
    const result = await pool.query('SELECT route_id FROM routes ORDER BY route_id');
    return result.rows.map(row => row.route_id);
  } catch (err) {
    return [];
  }
}

// ========== MAIN API ENDPOINTS ========== //

// GET all routes
app.get('/api/routes', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT route_id, route_name FROM routes ORDER BY route_id');
    res.json(rows);
  } catch (err) {
    console.error('Error fetching routes:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET stops for a route - FIXED VERSION
app.get('/api/routes/:routeId/stops', async (req, res) => {
  const { routeId } = req.params;
  
  try {
    // First check if route exists
    const routeCheck = await pool.query('SELECT route_id FROM routes WHERE route_id = $1', [routeId]);
    if (routeCheck.rows.length === 0) {
      const availableRoutes = await getAllRoutes();
      return res.status(404).json({ 
        error: `Route '${routeId}' not found`,
        available_routes: availableRoutes
      });
    }

    // Get stops for this route
    const query = `
      SELECT s.stop_name, rs.stop_sequence
      FROM route_stops rs
      JOIN stops s ON rs.stop_id = s.stop_id
      WHERE rs.route_id = $1
      ORDER BY rs.stop_sequence
    `;
    const { rows } = await pool.query(query, [routeId]);
    
    if (rows.length === 0) {
      return res.status(404).json({ 
        error: `Route '${routeId}' exists but has no stops configured`,
        solution: 'Check the route_stops table in the database'
      });
    }
    
    res.json(rows);
  } catch (err) {
    console.error('Error fetching stops:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET fare between stops
app.get('/api/routes/:routeId/fare', async (req, res) => {
  const { routeId } = req.params;
  const { fromStop, toStop } = req.query;

  try {
    const fareQuery = `SELECT calculate_fare($1, $2, $3) as fare_amount`;
    const fareResult = await pool.query(fareQuery, [routeId, fromStop, toStop]);
    
    if (!fareResult.rows[0].fare_amount) {
      return res.status(404).json({ error: 'Fare not found for this journey' });
    }

    const fareAmount = parseFloat(fareResult.rows[0].fare_amount);

    res.json({ 
      route_id: routeId,
      from_stop: fromStop,
      to_stop: toStop,
      fare_amount: fareAmount
    });
  } catch (err) {
    console.error('Error calculating fare:', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// Create order
app.post('/api/orders', async (req, res) => {
  try {
    const { routeId, fromStopName, toStopName, passengerName = 'Passenger' } = req.body;

    if (!routeId || !fromStopName || !toStopName) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Calculate fare
    const fareQuery = `SELECT calculate_fare($1, $2, $3) as fare_amount`;
    const fareResult = await pool.query(fareQuery, [routeId, fromStopName, toStopName]);
    
    if (!fareResult.rows[0].fare_amount) {
      return res.status(404).json({ error: 'Could not calculate fare' });
    }

    const fareAmount = parseFloat(fareResult.rows[0].fare_amount);

    // Create Razorpay order
    const options = {
      amount: Math.round(fareAmount * 100),
      currency: "INR",
      receipt: `receipt_${routeId}_${Date.now()}`
    };

    const order = await razorpay.orders.create(options);
    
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
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// Verify payment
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
      
      const paymentDetails = await razorpay.payments.fetch(razorpay_payment_id);
      const amount = paymentDetails.amount / 100;
      
      const query = `
        INSERT INTO tickets (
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

// Health check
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

// Simple test endpoint
app.get('/api/test', (req, res) => {
  res.json({
    message: 'API is working',
    timestamp: new Date().toISOString()
  });
});

// Root endpoint with debug links
app.get('/', (req, res) => {
  res.send(`
    <html>
      <head>
        <title>TSRTC Backend - Fixed Version</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 40px; }
          .success { color: green; }
          .error { color: red; }
          ul { line-height: 1.6; }
        </style>
      </head>
      <body>
        <h1>🚌 TSRTC Backend - Fixed Version</h1>
        
        <h2>Debug Endpoints:</h2>
        <ul>
          <li><a href="/health">Health Check</a></li>
          <li><a href="/api/debug/database">Database Debug (Check Routes & Stops)</a></li>
          <li><a href="/api/debug/route/10H">Debug Route 10H</a></li>
          <li><a href="/api/debug/route/47L">Debug Route 47L</a></li>
          <li><a href="/api/routes">All Routes</a></li>
          <li><a href="/api/routes/47L/stops">Stops for Route 47L</a></li>
          <li><a href="/api/routes/10H/stops">Stops for Route 10H</a></li>
        </ul>

        <h2>If stops are missing:</h2>
        <p>Run the SQL script again to populate route_stops table</p>
      </body>
    </html>
  `);
});

app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`📍 Available at: https://tsrtc-backend.onrender.com`);
});
