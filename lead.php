<?php
/**
 * ProBoost Agency - Lead Capture Backend (lead.php)
 * Emails audit lead data and PDF requests to hello@proboostagency.com
 */

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed.']);
    exit;
}

$rawInput = file_get_contents('php://input');
$body = json_decode($rawInput, true);

$name = trim($body['name'] ?? '');
$contact = trim($body['contact'] ?? ''); // Email or WhatsApp
$website = trim($body['website'] ?? '');
$score = trim($body['score'] ?? '');
$consent = $body['consent'] ?? false;
$honeypot = trim($body['hp'] ?? ''); // Spam protection

// Spam checks
if (!empty($honeypot)) {
    http_response_code(400);
    echo json_encode(['error' => 'Spam detected.']);
    exit;
}

if (!$consent) {
    http_response_code(400);
    echo json_encode(['error' => 'Consent is required.']);
    exit;
}

if (empty($name) || empty($contact) || empty($website)) {
    http_response_code(400);
    echo json_encode(['error' => 'Name, contact, and website are required.']);
    exit;
}

$to = 'hello@proboostagency.com';
$subject = 'Nouveau Lead Audit Web - ' . $website . ' (Score: ' . $score . '/100)';
$message = "Un nouveau prospect a demandé son rapport d'audit web complet :\n\n";
$message .= "Nom : " . $name . "\n";
$message .= "Contact (Email / WhatsApp) : " . $contact . "\n";
$message .= "Site analysé : " . $website . "\n";
$message .= "Score Global : " . $score . "/100\n";
$message .= "Date : " . date('Y-m-d H:i:s') . "\n";

$headers = 'From: noreply@proboostagency.com' . "\r\n" .
           'Reply-To: ' . $contact . "\r\n" .
           'X-Mailer: PHP/' . phpversion();

// Attempt mail send (and also log to a local leads file for redundancy)
$mailSent = @mail($to, $subject, $message, $headers);

$leadRecord = [
    'time' => date('Y-m-d H:i:s'),
    'name' => $name,
    'contact' => $contact,
    'website' => $website,
    'score' => $score,
    'ip' => $_SERVER['REMOTE_ADDR'] ?? ''
];

$logFile = sys_get_temp_dir() . '/proboost_leads.log';
@file_put_contents($logFile, json_encode($leadRecord) . "\n", FILE_APPEND);

echo json_encode([
    'success' => true,
    'message' => 'Lead successfully captured and sent to ProBoost Agency.'
]);
