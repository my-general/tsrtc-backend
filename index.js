require('dotenv').config();
const express = require('express');
const { Pool } = require('pg');
const Razorpay = require('razorpay');
const cors = require('cors');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3001;

// Debug environment variables (mask passwords)
console.log('🔧 Environment Variables Check:');
console.log('   PORT:', process.env.PORT);
console.log('   DB_HOST:', process.env.DB_HOST);
console.log('   DB_USER:', process.env.DB_USER);
console.log('   DB_NAME:', process.env.DB_NAME);
console.log('   DB_PORT:', process.env.DB_PORT);
console.log('   DATABASE_URL exists:', !!process.env.DATABASE_URL);
console.log('   RAZORPAY_KEY_ID exists:', !!process.env.RAZORPAY_KEY_ID);

// NEON DB CONFIGURATION
let pool;
try {
  if (process.env.DATABASE_URL) {
    console.log('📡 Using DATABASE_URL connection string');
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
  } else if (process.env.DB_HOST) {
    console.log('📡 Using individual DB variables');
    pool = new Pool({
      user: process.env.DB_USER,
      host: process.env.DB_HOST,
      database: process.env.DB_NAME,
      password: process.env.DB_PASSWORD,
      port: process.env.DB_PORT,
      ssl: { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
  } else {
    console.log('❌ No database configuration found');
    pool = null;
  }
} catch (err) {
  console.error('❌ Error creating pool:', err);
  pool = null;
}

if (pool) {
  pool.on('connect', () => {
    console.log('✅ New client connected to Neon DB');
  });

  pool.on('error', (err) => {
    console.error('❌ Database pool error:', err);
  });
}

// Test connection function
async function testConnection() {
  if (!pool) {
    console.log('❌ No pool available for connection test');
    return false;
  }

  try {
    console.log('🔄 Testing database connection...');
    const client = await pool.connect();
    const result = await client.query('SELECT NOW() as time, current_database() as db');
    console.log('✅ Database connection successful:');
    console.log('   Database:', result.rows[0].db);
    console.log('   Time:', result.rows[0].time);
    client.release();
    return true;
  } catch (err) {
    console.error('💥 Database connection failed:', err);
    console.error('   Error code:', err.code);
    console.error('   Error message:', err.message);
    return false;
  }
}

// Test connection on startup
setTimeout(() => {
  testConnection();
}, 2000);

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

app.use(express.json());
app.use(cors());

// ========== API ROUTES ========== //

// Simple health check without DB
app.get('/health', (req, res) => {
  res.json({ 
    status: 'API Server is running',
    database: 'Use /api/debug/db to check connection',
    timestamp: new Date().toISOString()
  });
});

// Detailed DB debug endpoint
app.get('/api/debug/db', async (req, res) => {
  if (!pool) {
    return res.status(500).json({
      status: 'error',
      message: 'Database pool not initialized',
      env_vars: {
        has_database_url: !!process.env.DATABASE_URL,
        has_db_host: !!process.env.DB_HOST,
        has_db_user: !!process.env.DB_USER
      }
    });
  }

  try {
    console.log('🔄 Testing DB connection from endpoint...');
    const result = await pool.query('SELECT NOW() as time, version() as version');
    
    res.json({
      status: 'success',
      message: 'Neon DB Connected Successfully',
      connection: 'Active',
      time: result.rows[0].time,
      version: result.rows[0].version,
      env: {
        using_connection_string: !!process.env.DATABASE_URL,
        host: process.env.DB_HOST || 'Using DATABASE_URL'
      }
    });
  } catch (err) {
    console.error('❌ DB debug endpoint error:', err);
    
    res.status(500).json({
      status: 'error',
      message: 'Database connection failed',
      error: err.message,
      error_code: err.code,
      suggestion: 'Check your DATABASE_URL or DB_* environment variables in Render'
    });
  }
});

// GET all routes
app.get('/api/routes', async (req, res) => {
  if (!pool) {
    return res.status(500).json({ error: 'Database not configured' });
  }

  try {
    console.log('📡 Fetching routes...');
    const { rows } = await pool.query('SELECT route_id, route_name FROM Routes ORDER BY route_id');
    console.log(`✅ Found ${rows.length} routes`);
    res.json(rows);
  } catch (err) {
    console.error('❌ Error fetching routes:', err.message);
    res.status(500).json({ 
      error: 'Database query failed',
      details: err.message 
    });
  }
});

// Test endpoint without DB
app.get('/api/test', (req, res) => {
  res.json({
    message: 'API is working without database',
    timestamp: new Date().toISOString(),
    environment: {
      node_version: process.version,
      platform: process.platform
    }
  });
});

// Root endpoint with diagnostics
app.get('/', (req, res) => {
  res.send(`
    <html>
      <head>
        <title>TSRTC Backend - Debug</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 40px; }
          .success { color: green; }
          .error { color: red; }
          .warning { color: orange; }
        </style>
      </head>
      <body>
        <h1>🚌 TSRTC Backend Debug Page</h1>
        
        <h2>Connection Status:</h2>
        <ul>
          <li>DATABASE_URL: ${process.env.DATABASE_URL ? '<span class="success">Set</span>' : '<span class="error">Not Set</span>'}</li>
          <li>DB_HOST: ${process.env.DB_HOST ? '<span class="success">' + process.env.DB_HOST + '</span>' : '<span class="error">Not Set</span>'}</li>
          <li>RAZORPAY_KEY_ID: ${process.env.RAZORPAY_KEY_ID ? '<span class="success">Set</span>' : '<span class="warning">Not Set</span>'}</li>
        </ul>

        <h2>Test Endpoints:</h2>
        <ul>
          <li><a href="/health">Health Check (No DB)</a></li>
          <li><a href="/api/test">API Test (No DB)</a></li>
          <li><a href="/api/debug/db">Database Connection Test</a></li>
          <li><a href="/api/routes">Get All Routes (Requires DB)</a></li>
        </ul>

        <h2>Environment Check:</h2>
        <p>Node.js: ${process.version}</p>
        <p>Platform: ${process.platform}</p>
      </body>
    </html>
  `);
});

app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`📍 Available at: https://tsrtc-backend.onrender.com`);
});
