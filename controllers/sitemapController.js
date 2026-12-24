const BlogPost = require('../models/BlogPost');
const Category = require('../models/Category');

// Generate sitemap.xml
exports.generateSitemap = async (req, res) => {
    try {
        // Ne récupérer que les exercices actifs (les solutions sont fusionnées dans les exercices)
        const posts = await BlogPost.find({
            isDeleted: { $ne: true },
            type: 'exercise'
        })
            .select('_id slug category updatedAt createdAt')
            .lean();

        // Récupérer les catégories pour indexer les pages piliers de chapitres non vides
        const categories = await Category.find()
            .select('_id name parent updatedAt createdAt')
            .lean();

        const baseUrl = 'https://www.mathematiques-bac.org';

        const escapeXml = (str) =>
            String(str)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&apos;');

        // Formatage standard YYYY-MM-DD
        const formatDate = (date) => {
            if (!date) return '2026-01-01';
            try {
                const parsed = new Date(date);
                if (Number.isNaN(parsed.getTime())) return '2026-01-01';
                return parsed.toISOString().split('T')[0];
            } catch (e) {
                return '2026-01-01';
            }
        };

        // Identifier les catégories contenant au moins un exercice actif (directement ou via leurs sous-catégories)
        const directPostCategoryIds = new Set(
            posts
                .filter(p => p.category)
                .map(p => p.category.toString())
        );

        const hasActiveExercise = (categoryId, visited = new Set()) => {
            if (!categoryId) return false;
            const idStr = categoryId.toString();
            if (visited.has(idStr)) return false;
            visited.add(idStr);
            if (directPostCategoryIds.has(idStr)) return true;
            const children = categories.filter(c => c.parent && c.parent.toString() === idStr);
            return children.some(child => hasActiveExercise(child._id, visited));
        };

        // Calcul de la date la plus récente parmi les exercices pour lastmod de l'accueil
        let latestPostDate = new Date('2026-01-01');
        posts.forEach(p => {
            const d = new Date(p.updatedAt || p.createdAt || 0);
            if (!Number.isNaN(d.getTime()) && d > latestPostDate) latestPostDate = d;
        });

        const seenUrls = new Set();
        let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
        xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n';
        xml += '        xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"\n';
        xml += '        xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9\n';
        xml += '        http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd">\n';

        const addUrl = (loc, lastmod, changefreq, priority) => {
            if (!loc || seenUrls.has(loc)) return;
            seenUrls.add(loc);
            xml += '  <url>\n';
            xml += `    <loc>${escapeXml(loc)}</loc>\n`;
            xml += `    <lastmod>${lastmod}</lastmod>\n`;
            xml += `    <changefreq>${changefreq}</changefreq>\n`;
            xml += `    <priority>${priority}</priority>\n`;
            xml += '  </url>\n';
        };

        // 1. Page d'accueil
        addUrl(`${baseUrl}/`, formatDate(latestPostDate), 'daily', '1.0');

        // 2. Pages Piliers des Chapitres / Catégories (uniquement celles contenant des exercices actifs)
        categories.forEach(cat => {
            const name = (cat.name || '').trim();
            if (!name || !hasActiveExercise(cat._id)) return;
            addUrl(
                `${baseUrl}/chapitre/${encodeURIComponent(name)}`,
                formatDate(cat.updatedAt || cat.createdAt || latestPostDate),
                'weekly',
                '0.8'
            );
        });

        // 3. Pages statiques d'information
        addUrl(`${baseUrl}/about`, '2026-02-01', 'monthly', '0.6');
        addUrl(`${baseUrl}/contact`, '2026-02-01', 'monthly', '0.5');
        addUrl(`${baseUrl}/privacy`, '2026-02-01', 'yearly', '0.3');

        // 4. Tous les exercices individuels enrichis (avec slugs sémantiques, dédupliqués)
        posts.forEach(post => {
            const rawIdentifier = (post.slug || (post._id ? post._id.toString() : '')).trim();
            if (!rawIdentifier) return;
            const identifier = encodeURIComponent(rawIdentifier);
            const lastModDate = formatDate(post.updatedAt || post.createdAt);
            addUrl(`${baseUrl}/post/${identifier}`, lastModDate, 'monthly', '0.7');
        });

        xml += '</urlset>';

        res.header('Content-Type', 'application/xml; charset=utf-8');
        res.header('X-Robots-Tag', 'noindex');
        res.send(xml);
    } catch (error) {
        console.error('Sitemap generation error:', error);
        res.status(500).send('Error generating sitemap');
    }
};

// Generate robots.txt
exports.generateRobots = (req, res) => {
    const robotsTxt = `User-agent: *
Allow: /

# Allow AdSense verification and rendering assets (CSS/JS/images)
Allow: /ads.txt
Allow: /css/
Allow: /js/
Allow: /img/
Allow: /assets/

# Disallow admin, authentication, and internal search pages
Disallow: /admin/
Disallow: /users/
Disallow: /login
Disallow: /register
Disallow: /search

# Allow important public content
Allow: /about
Allow: /privacy
Allow: /contact
Allow: /chapitre/
Allow: /post/

# Sitemap
Sitemap: https://www.mathematiques-bac.org/sitemap.xml`;

    res.type('text/plain');
    res.header('X-Robots-Tag', 'noindex');
    res.send(robotsTxt);
};
