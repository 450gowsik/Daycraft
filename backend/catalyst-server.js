/**
 * Catalyst AppSail entrypoint for the full-stack DayCraft build.
 * Secrets are supplied by AppSail environment variables, never committed.
 */
'use strict'

process.env.NODE_ENV = 'production'
if (!process.env.MONGODB_URI || !process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    console.error('MONGODB_URI and a strong JWT_SECRET are required.')
    process.exit(1)
}

const express = require('express')
const helmet = require('helmet')
const path = require('path')
const env = require('./src/config/env')
const { connectDB, disconnectDB } = require('./src/config/db')
const { connectRedis, disconnectRedis } = require('./src/config/redis')
const api = require('./src/app')

const app = express()
const publicDir = path.join(__dirname, 'public')
app.disable('x-powered-by')

app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "https://accounts.google.com", "https://checkout.razorpay.com"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://accounts.google.com"],
            fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
            imgSrc: ["'self'", "data:", "https:"],
            connectSrc: ["'self'", "https:"],
            frameSrc: ["'self'", "https://accounts.google.com", "https://api.razorpay.com"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"]
        }
    },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginEmbedderPolicy: false
}))

// The repository's OTP controller currently uses a mock SMS flow.
// Block all phone OTP entrypoints until real SMS verification is implemented.
app.post([
    '/api/auth/phone/send-otp', '/api/auth/phone/verify-otp',
    '/api/auth/phone/resend-otp', '/api/auth/send-otp',
    '/api/auth/verify-otp', '/api/auth/resend-otp'
], (_req, res) => res.status(503).json({
    success: false, message: 'Phone authentication is not available yet. Please use email sign-in.'
}))

// Preserve the existing API paths and same-origin refresh-token cookies.
app.use((req, res, next) => {
    if (/^\/api(?:\/|$)/i.test(req.path) || /^\/health\/?$/i.test(req.path)) {
        return api(req, res, (err) => {
            if (err) return next(err)
            res.status(404).json({ success: false, message: 'API route not found' })
        })
    }
    next()
})
app.use(express.static(publicDir, { index: false }))
app.get('*', (req, res) => {
    if (!req.accepts('html')) return res.sendStatus(404)
    res.sendFile(path.join(publicDir, 'index.html'))
})
app.use((err, _req, res, _next) => {
    console.error('Request failed:', err.message)
    res.status(500).json({ success: false, message: 'Server error' })
})

let server
async function start() {
    if (process.env.REDIS_URL) {
        try { connectRedis() } catch (_) { console.warn('Redis unavailable') }
    }
    await connectDB()
    const port = Number(process.env.X_ZOHO_CATALYST_LISTEN_PORT || process.env.PORT || 9000)
    server = app.listen(port, '0.0.0.0', () => console.log('DayCraft AppSail listening on port ' + port))
}
async function shutdown() {
    if (server) server.close()
    try { await disconnectRedis(); await disconnectDB() } finally { process.exit(0) }
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
start().catch(() => {
    console.error('DayCraft startup failed. Check the Atlas connection and environment settings.')
    process.exit(1)
})
