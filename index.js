require('dotenv').config();
const express = require('express');
const { Pool } = require('pg');
const Razorpay = require('razorpay');
const cors = require('cors');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3001;

// NEON DB SPECIFIC CONFIGURATION
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false
  },
  // Neon-specific settings
  max: 20, // Maximum number of clients in the pool
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  maxUses: 7500, // Close a connection after 7500 uses
});

// Test database connection on startup
pool.on('connect', () => {
  console.log('✅ Database connected successfully to Neon');
});

pool.on('error', (err) => {
  console.error('❌ Database connection error:', err);
});

// Verify connection on startup
async function testConnection() {
  try {
    const client = await pool.connect();
    const result = await client.query('SELECT NOW() as current_time');
    console.log('🚀 Neon DB Connection Test:', result.rows[0].current_time);
    client.release();
  } catch (err) {
    console.error('❌ Failed to connect to Neon DB:', err.message);
  }
}

testConnection();

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

app.use(express.json());
app.use(cors());

// Debug endpoint to test DB connection
app.get('/api/debug/db', async (req, res) => {
  try {
    const result = await pool.query('SELECT NOW() as current_time, version() as version');
    res.json({
      status: 'success',
      database: 'Neon DB connected',
      current_time: result.rows[0].current_time,
      version: result.rows[0].version
    });
  } catch (err) {
    console.error('Neon DB error:', err);
    res.status(500).json({
      status: 'error',
      database: 'Neon DB disconnected',
      error: err.message
    });
  }
});

// GET all routes
app.get('/api/routes', async (req, res) => {
  try {
    console.log('📡 Fetching routes from Neon DB...');
    const { rows } = await pool.query('SELECT route_id, route_name FROM Routes ORDER BY route_id');
    console.log(`✅ Found ${rows.length} routes`);
    res.json(rows);
  } catch (err) {
    console.error('❌ Error fetching routes:', err.stack);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET all stops for a specific route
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
      console.log(`❌ No stops found for route ${routeId}`);
      return res.status(404).json({ error: 'Route not found or has no stops.' });
    }
    console.log(`✅ Found ${rows.length} stops for route ${routeId}`);
    res.json(rows);
  } catch (err) {
    console.error('❌ Error fetching stops:', err.stack);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET fare between two stops
app.get('/api/routes/:routeId/fare', async (req, res) => {
  const { routeId } = req.params;
  const { fromStop, toStop } = req.query;

  try {
    console.log(`💰 Calculating fare for ${routeId}: ${fromStop} → ${toStop}`);
    
    // First verify route exists
    const routeCheck = await pool.query('SELECT route_id FROM Routes WHERE route_id = $1', [routeId]);
    if (routeCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Route not found' });
    }

    // Get fare using database function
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
    console.error('❌ Error calculating fare:', err.stack);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// Health check endpoint
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ 
      status: 'OK', 
      database: 'Neon DB Connected',
      timestamp: new Date().toISOString(),
      environment: process.env.NODE_ENV || 'development'
    });
  } catch (err) {
    res.status(500).json({ 
      status: 'Error', 
      database: 'Neon DB Disconnected',
      error: err.message 
    });
  }
});

app.get('/', (req, res) => {
  res.send('✅ TSRTC Backend is running with Neon DB.');
});

app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
  console.log(`📊 Using Neon DB: ${process.env.DB_HOST}`);
});
