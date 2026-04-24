const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);
const FILE_EXTENSION_PATTERN = /\.(pdf|docx?|xlsx?|pptx?|csv|zip|rar|7z|png|jpe?g|gif|webp|svg|mp3|mp4|webm|mov|avi)$/i;
const COMMON_MULTI_PART_TLDS = new Set([
  "co.uk",
  "org.uk",
  "gov.uk",
  "ac.uk",
  "co.in",
  "com.au",
  "net.au",
  "org.au",
  "co.nz",
  "com.br",
  "com.mx",
  "co.jp"
]);
const CSV_HEADERS = ["url", "elementType", "attribute", "label", "sourcePage", "internal", "siteScope", "siteDomain", "fileType", "protocol", "hostname"];

function downloadFile(filename, data, mimeType = "text/plain;charset=utf-8") {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function normalizeUrls(urls) {
  return [...new Set(
    urls
      .map(url => (url || "").trim())
      .filter(Boolean)
  )];
}

function parseUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isSupportedPageUrl(url) {
  const parsed = parseUrl(url);

  return Boolean(parsed && ALLOWED_PROTOCOLS.has(parsed.protocol));
}

function getFileType(pathname) {
  const match = pathname.toLowerCase().match(/\.([a-z0-9]+)$/i);

  return match ? match[1] : "";
}

function isIpAddress(hostname) {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":");
}

function getSiteDomain(hostname) {
  const normalized = String(hostname || "").toLowerCase();

  if (!normalized || normalized === "localhost" || isIpAddress(normalized)) {
    return normalized;
  }

  const parts = normalized.split(".").filter(Boolean);

  if (parts.length <= 2) {
    return normalized;
  }

  const tail = parts.slice(-2).join(".");

  if (COMMON_MULTI_PART_TLDS.has(tail) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }

  return tail;
}

function getSiteScope(urlHostname, pageHostname) {
  const normalizedUrlHost = String(urlHostname || "").toLowerCase();
  const normalizedPageHost = String(pageHostname || "").toLowerCase();

  if (!normalizedUrlHost || !normalizedPageHost) {
    return "external";
  }

  if (normalizedUrlHost === normalizedPageHost) {
    return "same-host";
  }

  if (getSiteDomain(normalizedUrlHost) === getSiteDomain(normalizedPageHost)) {
    return "same-site";
  }

  return "external";
}

function buildStructuredRecords(records, pageUrl) {
  const page = parseUrl(pageUrl);

  if (!page) {
    return [];
  }

  const seen = new Set();

  return records.flatMap(record => {
    const parsed = parseUrl(record.url);

    if (!parsed || !ALLOWED_PROTOCOLS.has(parsed.protocol)) {
      return [];
    }

    const structuredRecord = {
      url: parsed.href,
      elementType: (record.elementType || "unknown").trim(),
      attribute: (record.attribute || "").trim(),
      label: String(record.label || "").replace(/\s+/g, " ").trim().slice(0, 160),
      sourcePage: page.href,
      internal: parsed.origin === page.origin,
      siteScope: getSiteScope(parsed.hostname, page.hostname),
      siteDomain: getSiteDomain(parsed.hostname),
      fileType: getFileType(parsed.pathname),
      protocol: parsed.protocol.replace(":", ""),
      hostname: parsed.hostname
    };

    const key = [
      structuredRecord.url,
      structuredRecord.elementType,
      structuredRecord.attribute,
      structuredRecord.label
    ].join("||");

    if (seen.has(key)) {
      return [];
    }

    seen.add(key);

    return [structuredRecord];
  });
}

function filterRecords(records, options) {
  return records.filter(record => {
    const isFile = FILE_EXTENSION_PATTERN.test(new URL(record.url).pathname);

    if (options.internalOnly && !record.internal) return false;
    if (options.sameSiteOnly && record.siteScope === "external") return false;
    if (options.externalOnly && record.siteScope !== "external") return false;
    if (options.filesOnly && !isFile) return false;

    return true;
  });
}

function getUniqueUrlsFromRecords(records) {
  return normalizeUrls(records.map(record => record.url));
}

function escapeCsvValue(value) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function recordsToCsv(records) {
  const rows = [CSV_HEADERS.join(",")];

  records.forEach(record => {
    rows.push(CSV_HEADERS.map(header => escapeCsvValue(record[header])).join(","));
  });

  return rows.join("\r\n");
}
