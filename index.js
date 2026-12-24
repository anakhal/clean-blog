require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const cors = require("cors");
const compression = require("compression");
const app = express();
app.set("trust proxy", 1);

// Production environment configuration
const isProduction = process.env.NODE_ENV === "production";
const port = process.env.PORT || 8080;
const mongoose = require("mongoose");
const winston = require("winston");
const morgan = require("morgan");
const fs = require("fs");

// 🔒 Redirect middleware (place this FIRST)
app.use((req, res, next) => {
    if (isProduction && req.headers.host === "mathematiques-bac.org") {
        // Only redirect if it's a valid relative path (prevents open redirect attacks)
        if (req.url.startsWith("/") && !req.url.startsWith("//")) {
            return res.redirect(
                301,
                `https://www.mathematiques-bac.org${req.url}`,
            );
        }
        // Fallback to homepage if suspicious URL
        return res.redirect(301, "https://www.mathematiques-bac.org/");
    }
    next();
});
// After loading env, add quick diagnostics
console.log("=== Startup diagnostics ===");
const envKeys = Object.keys(process.env);
console.log("Env vars count:", envKeys.length);

// Check critical env vars presence (mask values)
function mask(v) {
    if (!v) return "<MISSING>";
    return v.length > 8 ? v.slice(0, 4) + "..." + v.slice(-4) : "*****";
}

console.log("MONGODB_URI:", process.env.MONGODB_URI ? "present" : "<MISSING>");
console.log(
    "SESSION_SECRET:",
    process.env.SESSION_SECRET ? "present" : "<MISSING>",
);
console.log(
    "RECAPTCHA_SITE_KEY:",
    process.env.RECAPTCHA_SITE_KEY ? "present" : "<MISSING>",
);
console.log(
    "RECAPTCHA_SECRET_KEY:",
    process.env.RECAPTCHA_SECRET_KEY ? "present" : "<MISSING>",
);
console.log(
    "SENDGRID_API_KEY:",
    process.env.SENDGRID_API_KEY ? "present" : "<MISSING>",
);
console.log(
    "CONTACT_EMAIL:",
    process.env.CONTACT_EMAIL ? mask(process.env.CONTACT_EMAIL) : "<MISSING>",
);
console.log("PORT (env):", process.env.PORT || "(not set, using default)");
console.log("NODE_ENV:", process.env.NODE_ENV || "(not set)");
console.log("=== End diagnostics ===\n");

// Configure Winston logger
if (!fs.existsSync("logs")) {
    try {
        fs.mkdirSync("logs", { recursive: true });
    } catch (e) {
        // In environments where filesystem is restricted, ignore error
    }
}

const winstonTransports = [
    new winston.transports.Console({
        format: isProduction
            ? winston.format.combine(
                  winston.format.timestamp(),
                  winston.format.json(),
              )
            : winston.format.combine(
                  winston.format.colorize(),
                  winston.format.simple(),
              ),
    }),
];

// Add file transports if logs directory is available
try {
    winstonTransports.push(
        new winston.transports.File({
            filename: "logs/error.log",
            level: "error",
        }),
        new winston.transports.File({ filename: "logs/combined.log" }),
    );
} catch (e) {
    // File logging fallback
}

const logger = winston.createLogger({
    level: isProduction ? "info" : "debug",
    format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.errors({ stack: true }),
        winston.format.json(),
    ),
    defaultMeta: { service: "clean-blog" },
    transports: winstonTransports,
});

// Enable gzip compression
app.use(compression());

// Request logging
app.use(morgan(isProduction ? "combined" : "dev"));

// Security middleware - Helmet
const cspDirectives = {
    defaultSrc: ["'self'"],
    styleSrc: [
        "'self'",
        "'unsafe-inline'",
        "https://fonts.googleapis.com",
        "https://cdnjs.cloudflare.com",
        "https://cdn.jsdelivr.net",
        "https://use.fontawesome.com",
        "https://www.google.com",
        "https://www.gstatic.com",
    ],
    fontSrc: [
        "'self'",
        "https://fonts.gstatic.com",
        "https://fonts.googleapis.com",
        "https://cdnjs.cloudflare.com",
        "https://cdn.jsdelivr.net",
        "https://use.fontawesome.com",
        "data:",
        "blob:",
    ],
    scriptSrc: [
        "'self'",
        "'unsafe-inline'",
        "'unsafe-eval'",
        "https://polyfill.io",
        "https://cdn.jsdelivr.net",
        "https://cdnjs.cloudflare.com",
        "https://use.fontawesome.com",
        "https://www.googletagmanager.com",
        "https://www.google-analytics.com",
        "https://www.google.com",
        "https://www.gstatic.com",
        "https://www.recaptcha.net",
    ],
    scriptSrcElem: [
        "'self'",
        "'unsafe-inline'",
        "https://polyfill.io",
        "https://cdn.jsdelivr.net",
        "https://cdnjs.cloudflare.com",
        "https://use.fontawesome.com",
        "https://www.googletagmanager.com",
        "https://www.google-analytics.com",
        "https://www.google.com",
        "https://www.gstatic.com",
        "https://www.recaptcha.net",
    ],
    scriptSrcAttr: ["'unsafe-inline'", "'unsafe-hashes'"],
    imgSrc: ["'self'", "data:", "https:", "http:"],
    connectSrc: [
        "'self'",
        "https://cdn.jsdelivr.net",
        "https://cdnjs.cloudflare.com",
        "https://use.fontawesome.com",
        "https://fonts.googleapis.com",
        "https://fonts.gstatic.com",
        "https://www.google-analytics.com",
        "https://www.googletagmanager.com",
        "https://analytics.google.com",
        "https://www.google.com",
        "https://www.gstatic.com",
        "https://www.recaptcha.net",
    ],
    frameSrc: ["'self'", "https://www.google.com", "https://www.recaptcha.net"],
    objectSrc: ["'none'"],
    mediaSrc: ["'self'"],
    workerSrc: ["'self'", "blob:"],
    childSrc: ["'self'", "blob:", "https://www.google.com", "https://www.recaptcha.net"],
};


app.use(
    helmet({
        contentSecurityPolicy: {
            directives: cspDirectives,
        },
        crossOriginEmbedderPolicy: false,
        strictTransportSecurity: isProduction,
    }),
);

// Detect search engine crawlers to prevent SEO indexing blocks (HTTP 429)
const isSearchEngineBot = (req) => {
    const userAgent = req.get("user-agent") || "";
    return /Googlebot|Google-InspectionTool|Google-PageSpeed-Insights|Google-Cloud-VertexBot|bingbot|Baiduspider|YandexBot|DuckDuckBot/i.test(
        userAgent,
    );
};

// Rate limiting middleware (generous for public browsing, immune for crawlers)
const limiter = rateLimit({
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
    max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 1000,
    message: "Too many requests from this IP, please try again later.",
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => {
        // Always allow Cloud Run health check probes
        if (req.path === "/health") return true;
        // Exempt legitimate search engine crawlers on read-only requests
        if ((req.method === "GET" || req.method === "HEAD") && isSearchEngineBot(req)) {
            return true;
        }
        return false;
    },
});

app.use(limiter);

// HTTPS redirect middleware for production
if (isProduction) {
    app.use((req, res, next) => {
        if (req.header("x-forwarded-proto") !== "https") {
            res.redirect(301, `https://${req.header("host")}${req.url}`);
        } else {
            next();
        }
    });
}

// SEO Headers middleware
app.use((req, res, next) => {
    // Set proper headers for SEO
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');

    const isPrivateOrUtilityPath =
        req.path.startsWith('/admin') ||
        req.path.startsWith('/users') ||
        req.path.startsWith('/login') ||
        req.path.startsWith('/register') ||
        req.path.startsWith('/search');

    if (!isPrivateOrUtilityPath) {
        // Allow indexing on public pages
        res.setHeader('X-Robots-Tag', 'index, follow');
    } else {
        // Block indexing on private/admin/search pages
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }

    next();
});

// CORS configuration
app.use(
    cors({
        origin: isProduction
            ? process.env.CORS_ORIGIN || false
            : ["http://localhost:3000", "http://localhost:4000", "http://localhost:8080"],
        credentials: true,
        optionsSuccessStatus: 200,
    }),
);

// MongoDB / Firestore (Enterprise Edition with MongoDB compatibility) connection
const MONGODB_URI = process.env.MONGODB_URI;
if (!MONGODB_URI) {
    console.error("❌ MONGODB_URI is not defined! Please set process.env.MONGODB_URI.");
}
mongoose.set("strictQuery", true);
mongoose.connection.on("error", (err) => {
    console.error("Database connection event error:", err.message);
});

if (MONGODB_URI) {
    mongoose
        .connect(MONGODB_URI)
        .then(async () => {
            console.log("Connected to MongoDB / Firestore (MongoDB API)");
            // Génération automatique des slugs manquants au démarrage (idempotent)
            try {
                const BlogPost = require("./models/BlogPost");
                const { slugify } = BlogPost;
                const postsWithoutSlug = await BlogPost.find({
                    $or: [{ slug: { $exists: false } }, { slug: null }, { slug: "" }],
                })
                    .select("_id title")
                    .lean();

                if (postsWithoutSlug.length > 0) {
                    console.log(`🔄 Génération automatique des slugs pour ${postsWithoutSlug.length} articles...`);
                    for (const p of postsWithoutSlug) {
                        const base = slugify(p.title || "exercice") || "exercice";
                        const slug = `${base}-${p._id.toString().slice(-6)}`;
                        await BlogPost.updateOne({ _id: p._id }, { $set: { slug } });
                    }
                    console.log(`✅ Slugs générés avec succès pour ${postsWithoutSlug.length} articles.`);
                }
            } catch (slugErr) {
                console.error("Avertissement lors de l'initialisation des slugs :", slugErr.message);
            }
        })
        .catch((err) => console.error("Database connection error:", err.message));
}

// Middlewares setup
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static file serving
app.use(
    express.static("public", {
        maxAge: isProduction ? "1d" : 0,
        etag: true,
        lastModified: true,
    }),
);

// Session middleware setup
const session = require("express-session");
const sessionConfig = require("./config/session");
app.use(session(sessionConfig));

// Authentication middleware
const { checkAuth } = require("./middleware/authMiddleware");
const { checkAdmin } = require("./middleware/adminMiddleware");
app.use(checkAuth);
app.use(checkAdmin);

// Debug middleware
app.use((req, res, next) => {
    console.log(`${req.method} ${req.path}`);
    console.log("Body:", req.body);
    next();
});

// Set view engine
app.set("view engine", "ejs");
app.set("trust proxy", 1);

// Make environment flag available to all templates
app.locals.isProduction = isProduction;

// Routes
const blogRoutes = require("./routes/blog");
const userRoutes = require("./routes/users");
const adminRoutes = require("./routes/admin");
app.use("/", blogRoutes);
app.use("/users", userRoutes);
app.use("/admin", adminRoutes);

// Contact routes
const contactController = require("./controllers/contactController");
const { validateContactForm } = require("./middleware/contactMiddleware");
app.get("/contact", contactController.showContact);
app.post("/contact", validateContactForm, contactController.sendMessage);

// Health check endpoint
app.get("/health", (req, res) => {
    const healthcheck = {
        uptime: process.uptime(),
        message: "OK",
        timestamp: new Date().toISOString(),
        environment: process.env.NODE_ENV || "development",
        database:
            mongoose.connection.readyState === 1 ? "connected" : "disconnected",
    };

    try {
        res.status(200).json(healthcheck);
    } catch (error) {
        healthcheck.message = error;
        res.status(503).json(healthcheck);
    }
});

// SEO routes
const sitemapController = require("./controllers/sitemapController");
app.get("/sitemap.xml", sitemapController.generateSitemap);
app.get("/robots.txt", sitemapController.generateRobots);

// Other routes
app.get("/about", (req, res) =>
    res.render("about", {
        showAds: false,
        seo: {
            title: "À propos - Mathématiques Bac & Prépas",
            description: "Découvrez la mission de Mathématiques-Bac.org : exercices corrigés et ressources de mathématiques pour le Bac Sciences Mathématiques et les classes préparatoires.",
            canonical: "https://www.mathematiques-bac.org/about",
        },
    }),
);
app.get("/privacy", (req, res) =>
    res.render("privacy", {
        showAds: false,
        seo: {
            title: "Politique de confidentialité - Mathématiques Bac & Prépas",
            description: "Politique de confidentialité et protection des données personnelles sur Mathématiques-Bac.org.",
            canonical: "https://www.mathematiques-bac.org/privacy",
        },
    }),
);

// Start server
const server = app.listen(port, "0.0.0.0", () => {
    console.log(
        `Server is running on port ${port} (listening on 0.0.0.0 - all interfaces)`,
    );
    console.log(`Environment: ${process.env.NODE_ENV || "development"}`);
    console.log(`Ready to accept connections!`);
});

// Graceful shutdown handling for Cloud Run lifecycle
const handleShutdown = async (signal) => {
    console.log(`\n${signal} signal received. Starting graceful shutdown...`);
    server.close(async () => {
        console.log("HTTP server closed.");
        try {
            await mongoose.connection.close(false);
            console.log("MongoDB / Firestore connection closed.");
        } catch (err) {
            console.error("Error closing database connection:", err.message);
        }
        process.exit(0);
    });

    // Force exit if connections take too long to drain
    setTimeout(() => {
        console.error("Could not close connections in time, forcefully shutting down");
        process.exit(1);
    }, 10000).unref();
};

process.on("SIGTERM", () => handleShutdown("SIGTERM"));
process.on("SIGINT", () => handleShutdown("SIGINT"));

process.on("unhandledRejection", (reason) => {
    console.error("Unhandled Promise Rejection:", reason?.message || reason);
});
