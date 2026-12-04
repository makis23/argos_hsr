// apps/server/src/config/database.ts
import mysql, { PoolOptions } from 'mysql2/promise';
import env from './env';
import fs from 'fs';
import path from 'path';

// Helper function to get SSL certificate paths
const getSslCertificates = () => {

  const certDir = path.join(process.cwd(), 'certs');
  
  try {
    return {
      ca: fs.readFileSync(path.join(certDir, 'server-ca.pem')),
      key: fs.readFileSync(path.join(certDir, 'client-key.pem')),
      cert: fs.readFileSync(path.join(certDir, 'client-cert.pem')),
    };
  } catch (error) {
    console.error('Failed to read SSL certificates:', error);
    console.error(`Expected certificates in: ${certDir}`);
    console.error('Make sure the SSL certificate files exist at the specified location.');
    return null;
  }
};

const createPool = (config: {
  host: string;
  user: string;
  password: string;
  database: string;
  port: number;
}) => {
  if (process.env.NODE_ENV === 'production') {
    console.log('Creating production pool with socket connection');



    
     const prodConfig: PoolOptions = {
      user: config.user,
      password: config.password,
      database: config.database,
      socketPath: `/cloudsql/${config.host.replace('/cloudsql/', '')}`,
      waitForConnections: true,
      // The paginated-scan batch issues 7 concurrent queries per request;
      // at the old limit of 5 they split into two waves and the parallelism
      // win was lost. Cloud SQL max_connections is 4030 — two pools x 10
      // per instance is nowhere near it.
      connectionLimit: 10,
    };
    return mysql.createPool(prodConfig);
  }





  // Development
  console.log('Creating development pool');

  const devConfig: PoolOptions = {
    ...config,
    waitForConnections: true,
    connectionLimit: 10,
  };

  // 🚩 If using proxy, do NOT add SSL
  if (config.host === '127.0.0.1' || process.env.USE_PROXY === 'true') {
    console.log('Detected Cloud SQL Proxy — skipping SSL');
  } else {
    // Normal direct-connection SSL
    const sslCerts = getSslCertificates();
    if (sslCerts) {
      devConfig.ssl = sslCerts;
      console.log('SSL certificates loaded successfully');
    } else {
      console.log('SSL certificates not found, falling back to basic SSL');
      devConfig.ssl = { rejectUnauthorized: false };
    }
  }

  return mysql.createPool(devConfig);
};


// Create the database pool
const createArgosPool = () => {
 try {
   const pool = createPool({
     host: env.ARGOS_DB_HOST,
     user: env.ARGOS_DB_USER,
     password: env.ARGOS_DB_PASSWORD,
     database: env.ARGOS_DB_NAME,
     port: env.ARGOS_DB_PORT,
   });

 
   pool
     .getConnection()
     .then((connection) => {
       console.log('✅ Database connected successfully');
       console.log(`Connected to ${env.ARGOS_DB_HOST} as ${env.ARGOS_DB_USER}`);
       connection.release();
     })
     .catch((err) => {
       console.error('❌ Database connection error for argos pool:', err);
     });

   return pool;
 } catch (error) {
   console.error('Error creating database pool argos:', error);
   throw error;
 }
};


export const argosPool = createArgosPool();



export default argosPool;