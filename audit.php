<?php
/**
 * ProBoost Agency - Free Website Audit Backend (audit.php)
 * Performs server-side checks and fetches PageSpeed Insights API v5 data (Mobile & Desktop).
 * Security: SSRF protection (private/local IP blocking), URL validation, timeout, rate limiting.
 */

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: POST, GET, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

// Configuration Constants
define('PSI_API_KEY', getenv('PSI_API_KEY') ?: '');
define('TIMEOUT_SEC', 15);
define('MAX_CONTENT_SIZE', 2 * 1024 * 1024); // 2MB

// Rate Limiting via session/file
$clientIp = $_SERVER['REMOTE_ADDR'] ?? '127.0.0.1';
$rateLimitFile = sys_get_temp_dir() . '/proboost_audit_rl_' . md5($clientIp);
$currentTime = time();
if (file_exists($rateLimitFile)) {
    $data = json_decode(file_get_contents($rateLimitFile), true);
    if ($data && ($currentTime - $data['time'] < 10) && $data['count'] > 5) {
        http_response_code(429);
        echo json_encode(['error' => 'Rate limit exceeded. Please wait a moment before trying again.']);
        exit;
    }
    $count = ($currentTime - $data['time'] < 10) ? $data['count'] + 1 : 1;
} else {
    $count = 1;
}
file_put_contents($rateLimitFile, json_encode(['time' => $currentTime, 'count' => $count]));

// Get input URL
$inputUrl = '';
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $rawInput = file_get_contents('php://input');
    $body = json_decode($rawInput, true);
    $inputUrl = $body['url'] ?? '';
} else {
    $inputUrl = $_GET['url'] ?? '';
}

$inputUrl = trim($inputUrl);
if (empty($inputUrl)) {
    http_response_code(400);
    echo json_encode(['error' => 'URL is required.']);
    exit;
}

// Normalize URL
if (!preg_match('/^https?:\/\//i', $inputUrl)) {
    $inputUrl = 'https://' . $inputUrl;
}

$parsedUrl = parse_url($inputUrl);
if (!$parsedUrl || !isset($parsedUrl['host'])) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid URL provided.']);
    exit;
}

$scheme = strtolower($parsedUrl['scheme']);
if ($scheme !== 'http' && $scheme !== 'https') {
    http_response_code(400);
    echo json_encode(['error' => 'Only HTTP and HTTPS protocols are allowed.']);
    exit;
}

$host = $parsedUrl['host'];

// SSRF Protection: Check IP address
function isPrivateOrLocalIp($ip) {
    if (!filter_var($ip, FILTER_VALIDATE_IP)) return true;
    
    // Check IPv4 private/reserved ranges
    $privateIps = [
        '10.0.0.0/8',
        '172.16.0.0/12',
        '192.168.0.0/16',
        '127.0.0.0/8',
        '169.254.0.0/16',
        '0.0.0.0/8',
        '100.64.0.0/10',
        '192.0.2.0/24',
        '198.51.100.0/24',
        '203.0.113.0/24',
        '224.0.0.0/4',
        '240.0.0.0/4'
    ];

    foreach ($privateIps as $range) {
        list($subnet, $bits) = explode('/', $range);
        $ipLong = ip2long($ip);
        $subnetLong = ip2long($subnet);
        $mask = -1 << (32 - $bits);
        if (($ipLong & $mask) == ($subnetLong & $mask)) {
            return true;
        }
    }

    // Check IPv6 private/local ranges
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6)) {
        if (in_array(strtolower($ip), ['::1', '::', 'fec0::/10', 'fc00::/7', 'fe80::/10'])) {
            return true;
        }
    }

    return false;
}

$resolvedIp = gethostbyname($host);
if ($resolvedIp === $host && !filter_var($host, FILTER_VALIDATE_IP)) {
    http_response_code(400);
    echo json_encode(['error' => 'Could resolve domain name.']);
    exit;
}

$ipToCheck = filter_var($host, FILTER_VALIDATE_IP) ? $host : $resolvedIp;
if (isPrivateOrLocalIp($ipToCheck)) {
    http_response_code(403);
    echo json_encode(['error' => 'Access to internal or private network addresses is forbidden.']);
    exit;
}

// Fetch target site HTML with cURL
$ch = curl_init();
curl_setopt($ch, CURLOPT_URL, $inputUrl);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
curl_setopt($ch, CURLOPT_FOLLOWLOCATION, true);
curl_setopt($ch, CURLOPT_MAXREDIRS, 3);
curl_setopt($ch, CURLOPT_TIMEOUT, TIMEOUT_SEC);
curl_setopt($ch, CURLOPT_USERAGENT, 'ProBoostSEOAnalyzer/1.0 (+https://proboostagency.com)');
curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, true);
curl_setopt($ch, CURLOPT_HEADER, true);

$response = curl_exec($ch);
$curlError = curl_error($ch);
$httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
$effectiveUrl = curl_getinfo($ch, CURLINFO_EFFECTIVE_URL);
$headerSize = curl_getinfo($ch, CURLINFO_HEADER_SIZE);
curl_close($ch);

if ($response === false || $httpCode >= 400) {
    // If target site blocks curl or fails, we can still provide PSI or partial analysis, but let's report gracefully
    $htmlContent = '';
    $headersRaw = '';
} else {
    $headersRaw = substr($response, 0, $headerSize);
    $htmlContent = substr($response, $headerSize);
}

// Check redirect IP if effective URL changed
if ($effectiveUrl && $effectiveUrl !== $inputUrl) {
    $effParsed = parse_url($effectiveUrl);
    if (isset($effParsed['host'])) {
        $effIp = gethostbyname($effParsed['host']);
        if (isPrivateOrLocalIp($effIp)) {
            http_response_code(403);
            echo json_encode(['error' => 'Redirect to internal or private network address is forbidden.']);
            exit;
        }
    }
}

// Server checks analysis
$checks = [
    'https' => (strtolower(parse_url($inputUrl, PHP_URL_SCHEME)) === 'https'),
    'title' => false,
    'titleLength' => 0,
    'titleText' => '',
    'metaDescription' => false,
    'metaDescriptionLength' => 0,
    'h1Count' => 0,
    'h2Count' => 0,
    'canonical' => false,
    'robotsTxt' => false,
    'sitemap' => false,
    'jsonLd' => false,
    'openGraph' => false,
    'imageAltMissing' => 0,
    'totalImages' => 0,
    'securityHeaders' => [
        'x-content-type-options' => false,
        'strict-transport-security' => false,
        'content-security-policy' => false,
        'x-frame-options' => false,
    ],
    'hasPhone' => false,
    'hasWhatsapp' => false,
    'hasContactForm' => false,
    'hasBooking' => false,
];

if (!empty($htmlContent)) {
    // Suppress libxml warnings
    libxml_use_internal_errors(true);
    $dom = new DOMDocument();
    @$dom->loadHTML($htmlContent);
    libxml_clear_errors();

    $xpath = new DOMXPath($dom);

    // Title
    $titles = $xpath->query('//title');
    if ($titles->length > 0) {
        $checks['titleText'] = trim($titles->item(0)->textContent);
        $checks['titleLength'] = mb_strlen($checks['titleText']);
        $checks['title'] = ($checks['titleLength'] >= 10 && $checks['titleLength'] <= 65);
    }

    // Meta Description
    $metas = $xpath->query('//meta[@name="description" or @property="og:description"]');
    if ($metas->length > 0) {
        $descText = trim($metas->item(0)->getAttribute('content'));
        $checks['metaDescriptionLength'] = mb_strlen($descText);
        $checks['metaDescription'] = ($checks['metaDescriptionLength'] >= 50 && $checks['metaDescriptionLength'] <= 165);
    }

    // H1 and H2
    $h1s = $xpath->query('//h1');
    $checks['h1Count'] = $h1s->length;

    $h2s = $xpath->query('//h2');
    $checks['h2Count'] = $h2s->length;

    // Canonical
    $canonicals = $xpath->query('//link[@rel="canonical"]');
    $checks['canonical'] = ($canonicals->length > 0);

    // JSON-LD
    $scripts = $xpath->query('//script[@type="application/ld+json"]');
    $checks['jsonLd'] = ($scripts->length > 0);

    // Open Graph
    $og = $xpath->query('//meta[starts-with(@property, "og:")]');
    $checks['openGraph'] = ($og->length >= 3);

    // Images alt text
    $images = $xpath->query('//img');
    $checks['totalImages'] = $images->length;
    $missingAlt = 0;
    foreach ($images as $img) {
        if (!$img->hasAttribute('alt') || trim($img->getAttribute('alt')) === '') {
            $missingAlt++;
        }
    }
    $checks['imageAltMissing'] = $missingAlt;

    // Contact elements (phone, whatsapp, form, booking)
    $fullTextLower = mb_strtolower($htmlContent);
    $checks['hasPhone'] = (preg_match('/(tel:|\+212|0[5-7]\d{8}|06\d{8})/', $htmlContent) === 1);
    $checks['hasWhatsapp'] = (strpos($fullTextLower, 'wa.me') !== false || strpos($fullTextLower, 'whatsapp') !== false);
    $checks['hasContactForm'] = ($xpath->query('//form')->length > 0 || strpos($fullTextLower, 'contact') !== false);
    $checks['hasBooking'] = (strpos($fullTextLower, 'reserver') !== false || strpos($fullTextLower, 'booking') !== false || strpos($fullTextLower, 'réserver') !== false || strpos($fullTextLower, 'book now') !== false);
}

// Check robots.txt and sitemap
$parsedBase = parse_url($inputUrl);
$baseUrl = $parsedBase['scheme'] . '://' . $parsedBase['host'] . (isset($parsedBase['port']) ? ':' . $parsedBase['port'] : '');

$chRobots = curl_init($baseUrl . '/robots.txt');
curl_setopt($chRobots, CURLOPT_RETURNTRANSFER, true);
curl_setopt($chRobots, CURLOPT_TIMEOUT, 5);
curl_setopt($chRobots, CURLOPT_NOBODY, true);
curl_exec($chotsCode = curl_getinfo($chRobots, CURLINFO_HTTP_CODE));
$checks['robotsTxt'] = ($curl_getinfo($chRobots, CURLINFO_HTTP_CODE) === 200);
curl_close($chRobots);

$chSitemap = curl_init($baseUrl . '/sitemap.xml');
curl_setopt($chSitemap, CURLOPT_RETURNTRANSFER, true);
curl_setopt($chSitemap, CURLOPT_TIMEOUT, 5);
curl_setopt($chSitemap, CURLOPT_NOBODY, true);
curl_exec($chSitemap);
$checks['sitemap'] = (curl_getinfo($chSitemap, CURLINFO_HTTP_CODE) === 200);
curl_close($chSitemap);

// Security headers check from raw headers
$headersLower = strtolower($headersRaw);
if (strpos($headersLower, 'x-content-type-options') !== false) $checks['securityHeaders']['x-content-type-options'] = true;
if (strpos($headersLower, 'strict-transport-security') !== false) $checks['securityHeaders']['strict-transport-security'] = true;
if (strpos($headersLower, 'content-security-policy') !== false) $checks['securityHeaders']['content-security-policy'] = true;
if (strpos($headersLower, 'x-frame-options') !== false) $checks['securityHeaders']['x-frame-options'] = true;

// Fetch PageSpeed Insights API (Mobile & Desktop)
function fetchPsi($url, $strategy) {
    $apiKey = PSI_API_KEY;
    $psiUrl = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=" . urlencode($url) . "&strategy=" . $strategy . "&category=performance&category=seo&category=accessibility&category=best-practices";
    if (!empty($apiKey)) {
        $psiUrl .= "&key=" . urlencode($apiKey);
    }

    $ch = curl_init();
    curl_setopt($ch, CURLOPT_URL, $psiUrl);
    curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
    curl_setopt($ch, CURLOPT_TIMEOUT, 20);
    $res = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($res && $code === 200) {
        return json_decode($res, true);
    }
    return null;
}

$psiMobile = fetchPsi($inputUrl, 'mobile');
$psiDesktop = fetchPsi($inputUrl, 'desktop');

// Parse PSI results
$psiData = [
    'mobile' => [
        'performance' => isset($psiMobile['lighthouseResult']['categories']['performance']['score']) ? round($psiMobile['lighthouseResult']['categories']['performance']['score'] * 100) : null,
        'seo' => isset($psiMobile['lighthouseResult']['categories']['seo']['score']) ? round($psiMobile['lighthouseResult']['categories']['seo']['score'] * 100) : null,
        'accessibility' => isset($psiMobile['lighthouseResult']['categories']['accessibility']['score']) ? round($psiMobile['lighthouseResult']['categories']['accessibility']['score'] * 100) : null,
        'bestPractices' => isset($psiMobile['lighthouseResult']['categories']['best-practices']['score']) ? round($psiMobile['lighthouseResult']['categories']['best-practices']['score'] * 100) : null,
        'audits' => $psiMobile['lighthouseResult']['audits'] ?? []
    ],
    'desktop' => [
        'performance' => isset($psiDesktop['lighthouseResult']['categories']['performance']['score']) ? round($psiDesktop['lighthouseResult']['categories']['performance']['score'] * 100) : null,
        'seo' => isset($psiDesktop['lighthouseResult']['categories']['seo']['score']) ? round($psiDesktop['lighthouseResult']['categories']['seo']['score'] * 100) : null,
        'accessibility' => isset($psiDesktop['lighthouseResult']['categories']['accessibility']['score']) ? round($psiDesktop['lighthouseResult']['categories']['accessibility']['score'] * 100) : null,
        'bestPractices' => isset($psiDesktop['lighthouseResult']['categories']['best-practices']['score']) ? round($psiDesktop['lighthouseResult']['categories']['best-practices']['score'] * 100) : null,
    ]
];

// Calculate Category Scores (/100)
// 1. Speed
$speedScores = [];
if ($psiData['mobile']['performance'] !== null) $speedScores[] = $psiData['mobile']['performance'];
if ($psiData['desktop']['performance'] !== null) $speedScores[] = $psiData['desktop']['performance'];
$speedScore = count($speedScores) > 0 ? round(array_sum($speedScores) / count($speedScores)) : null;

// 2. Google SEO
$seoScores = [];
if ($psiData['mobile']['seo'] !== null) $seoScores[] = $psiData['mobile']['seo'];
if ($checks['title']) $seoScores[] = 90; else $seoScores[] = 40;
if ($checks['metaDescription']) $seoScores[] = 90; else $seoScores[] = 40;
if ($checks['canonical']) $seoScores[] = 100; else $seoScores[] = 30;
if ($checks['robotsTxt']) $seoScores[] = 100; else $seoScores[] = 40;
if ($checks['sitemap']) $seoScores[] = 100; else $seoScores[] = 40;
$seoScore = count($seoScores) > 0 ? round(array_sum($seoScores) / count($seoScores)) : null;

// 3. Mobile
$mobileScores = [];
if ($psiData['mobile']['performance'] !== null) $mobileScores[] = $psiData['mobile']['performance'];
if ($checks['https']) $mobileScores[] = 100; else $mobileScores[] = 0;
$mobileScore = count($mobileScores) > 0 ? round(array_sum($mobileScores) / count($mobileScores)) : null;

// 4. Security
$secCount = 0;
$secTotal = 5;
if ($checks['https']) $secCount++;
if ($checks['securityHeaders']['x-content-type-options']) $secCount++;
if ($checks['securityHeaders']['strict-transport-security']) $secCount++;
if ($checks['securityHeaders']['content-security-policy']) $secCount++;
if ($checks['securityHeaders']['x-frame-options']) $secCount++;
$securityScore = round(($secCount / $secTotal) * 100);

// 5. Navigation
$navCount = 0;
$navTotal = 5;
if ($checks['sitemap']) $navCount++;
if ($checks['jsonLd']) $navCount++;
if ($checks['hasBooking']) $navCount++;
if ($checks['hasWhatsapp'] || $checks['hasPhone']) $navCount++;
if ($checks['canonical']) $navCount++;
$navigationScore = round(($navCount / $navTotal) * 100);

// 6. Content
$contentCount = 0;
$contentTotal = 5;
if ($checks['h1Count'] === 1) $contentCount++;
if ($checks['h2Count'] > 0) $contentCount++;
if ($checks['metaDescription']) $contentCount++;
if ($checks['openGraph']) $contentCount++;
if ($checks['totalImages'] > 0 && ($checks['imageAltMissing'] / max(1, $checks['totalImages'])) < 0.2) $contentCount++;
$contentScore = round(($contentCount / $contentTotal) * 100);

// Global Score (average of available categories)
$catScores = [$speedScore, $seoScore, $mobileScore, $securityScore, $navigationScore, $contentScore];
$validCatScores = array_filter($catScores, function($s) { return $s !== null; });
$globalScore = count($validCatScores) > 0 ? round(array_sum($validCatScores) / count($validCatScores)) : 0;

// Output result JSON
echo json_encode([
    'success' => true,
    'url' => $inputUrl,
    'globalScore' => $globalScore,
    'categories' => [
        'speed' => $speedScore,
        'seo' => $seoScore,
        'mobile' => $mobileScore,
        'security' => $securityScore,
        'navigation' => $navigationScore,
        'content' => $contentScore,
    ],
    'checks' => $checks,
    'psi' => $psiData
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
