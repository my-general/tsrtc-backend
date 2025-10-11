require('dotenv').config();
const express = require('express');
const { Pool } = require('pg');
const Razorpay = require('razorpay');
const cors = require('cors');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3001;

// NEON DB CONFIGURATION - USING CONNECTION STRING
console.log('🔧 Initializing Neon DB connection...');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false
  },
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

// Database connection events
pool.on('connect', () => {
  console.log('✅ New client connected to Neon DB');
});

pool.on('error', (err) => {
  console.error('❌ Database pool error:', err);
});

// Test connection on startup
async function initializeDatabase() {
  try {
    const client = await pool.connect();
    const result = await client.query('SELECT NOW() as time, current_database() as db');
    console.log('🚀 Successfully connected to Neon DB:');
    console.log('   Database:', result.rows[0].db);
    console.log('   Time:', result.rows[0].time);
    client.release();
  } catch (err) {
    console.error('💥 Failed to connect to Neon DB:', err.message);
    console.log('💡 Check your DATABASE_URL in Render environment variables');
  }
}

initializeDatabase();

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

app.use(express.json());
app.use(cors());

// ========== API ROUTES ========== //

// Health check
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ 
      status: 'OK', 
      database: 'Connected to Neon DB',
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

// Debug endpoint
app.get('/api/debug/db', async (req, res) => {
  try {
    const result = await pool.query('SELECT NOW() as time, version() as version');
    res.json({
      status: 'success',
      database: 'Neon DB Connected',
      connection: 'Pooled via Connection Pooler',
      time: result.rows[0].time,
      version: result.rows[0].version
    });
  } catch (err) {
    res.status(500).json({
      status: 'error',
      error: err.message
    });
  }
});

// GET all routes
app.get('/api/routes', async (req, res) => {
  try {
    console.log('📡 Fetching routes...');
    const { rows } = await pool.query('SELECT route_id, route_name FROM Routes ORDER BY route_id');
    console.log(`✅ Found ${rows.length} routes`);
    res.json(rows);
  } catch (err) {
    console.error('❌ Error fetching routes:', err.message);
    res.status(500).json({ 
      error: 'Failed to fetch routes',
      details: err.message 
    });
  }
});

// GET stops for a route
app.get('/api/routes/:routeId/stops', async (req, res) => {
  const { routeId } = req.params;
  try {
    console.log(`📡 Fetching stops for route ${routeId}...`);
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
    
    console.log(`✅ Found ${rows.length} stops for route ${routeId}`);
    res.json(rows);
  } catch (err) {
    console.error('❌ Error fetching stops:', err.message);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET fare calculation
app.get('/api/routes/:routeId/fare', async (req, res) => {
  const { routeId } = req.params;
  const { fromStop, toStop } = req.query;

  try {
    console.log(`💰 Calculating fare: ${routeId} (${fromStop} → ${toStop})`);
    
    const fareQuery = `SELECT calculate_fare($1, $2, $3) as fare_amount`;
    const fareResult = await pool.query(fareQuery, [routeId, fromStop, toStop]);
    
    if (!fareResult.rows[0].fare_amount) {
      return res.status(404).json({ error: 'Fare not found for this journey' });
    }

    const fareAmount = parseFloat(fareResult.rows[0].fare_amount);
    console.log(`✅ Calculated fare: ₹${fareAmount}`);

    res.json({ 
      route_id: routeId,
      from_stop: fromStop,
      to_stop: toStop,
      fare_amount: fareAmount
    });

  } catch (err) {
    console.error('❌ Error calculating fare:', err.message);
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

// Root endpoint
app.get('/', (req, res) => {
  res.send(`
    <html>
      <head><title>TSRTC Backend</title></head>
      <body>
        <h1>✅ TSRTC Backend is Running</h1>
        <p>Connected to Neon DB with Connection Pooler</p>
        <h3>Test Endpoints:</h3>
        <ul>
          <li><a href="/health">Health Check</a></li>
          <li><a href="/api/debug/db">DB Connection Test</a></li>
          <li><a href="/api/routes">All Routes</a></li>
          <li><a href="/api/routes/47L/stops">Stops for Route 47L</a></li>
        </ul>
      </body>
    </html>
  `);
});

app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`📊 Using Neon DB with connection pooler`);
});
