const state = {
  pageUrl: "",
  scannedAt: "",
  allRecords: [],
  records: [],
  urls: []
};

const elements = {
  extractBtn: document.getElementById("extractBtn"),
  copyBtn: document.getElementById("copyBtn"),
  downloadCsvBtn: document.getElementById("downloadCsv"),
  downloadJsonBtn: document.getElementById("downloadJson"),
  internalOnly: document.getElementById("internalOnly"),
  sameSiteOnly: document.getElementById("sameSiteOnly"),
  externalOnly: document.getElementById("externalOnly"),
  filesOnly: document.getElementById("filesOnly"),
  output: document.getElementById("output"),
  status: document.getElementById("status"),
  resultMeta: document.getElementById("resultMeta"),
  summary: document.getElementById("summary")
};

function setStatus(message, type = "info") {
  elements.status.textContent = message;
  elements.status.className = `status ${type}`;
}

function formatTypeLabel(value) {
  return value
    .split("-")
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function updateActionState() {
  const hasRecords = state.records.length > 0;

  elements.copyBtn.disabled = !hasRecords;
  elements.downloadCsvBtn.disabled = !hasRecords;
  elements.downloadJsonBtn.disabled = !hasRecords;
}

function updateResultMeta() {
  if (state.records.length === 0) {
    elements.resultMeta.textContent = "No URLs extracted yet.";
    return;
  }

  const typeCount = new Set(state.records.map(record => record.elementType)).size;
  const urlSuffix = state.urls.length === 1 ? "" : "s";
  const recordSuffix = state.records.length === 1 ? "" : "s";
  const typeSuffix = typeCount === 1 ? "" : "s";

  elements.resultMeta.textContent = `${state.urls.length} unique URL${urlSuffix} from ${state.records.length} extracted record${recordSuffix} across ${typeCount} element type${typeSuffix}.`;
}

function renderSummary() {
  elements.summary.replaceChildren();

  if (state.records.length === 0) {
    const empty = document.createElement("span");
    empty.className = "summary-empty";
    empty.textContent = "Run a scan to see extraction breakdowns.";
    elements.summary.appendChild(empty);
    return;
  }

  const counts = state.records.reduce((map, record) => {
    map.set(record.elementType, (map.get(record.elementType) || 0) + 1);
    return map;
  }, new Map());

  [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, 8)
    .forEach(([type, count]) => {
      const chip = document.createElement("span");
      chip.className = "summary-chip";
      chip.textContent = `${formatTypeLabel(type)}: ${count}`;
      elements.summary.appendChild(chip);
    });
}

function setDisplayedRecords(records) {
  state.records = records;
  state.urls = getUniqueUrlsFromRecords(records);

  elements.output.value = state.urls.join("\n");

  updateActionState();
  updateResultMeta();
  renderSummary();
}

function enforceExclusiveFilters(changedElement) {
  const scopeFilters = [elements.internalOnly, elements.sameSiteOnly, elements.externalOnly];

  if (!scopeFilters.includes(changedElement) || !changedElement.checked) {
    return;
  }

  scopeFilters.forEach(filterElement => {
    if (filterElement !== changedElement) {
      filterElement.checked = false;
    }
  });
}

function getFilterOptions(pageUrl) {
  return {
    pageUrl,
    internalOnly: elements.internalOnly.checked,
    sameSiteOnly: elements.sameSiteOnly.checked,
    externalOnly: elements.externalOnly.checked,
    filesOnly: elements.filesOnly.checked
  };
}

function applyCurrentFilters() {
  if (!state.pageUrl) {
    setDisplayedRecords([]);
    return;
  }

  const filteredRecords = filterRecords(state.allRecords, getFilterOptions(state.pageUrl));
  setDisplayedRecords(filteredRecords);
}

function getFilterSummaryLabel() {
  const labels = [];

  if (elements.internalOnly.checked) {
    labels.push("same-host URLs");
  }
  else if (elements.sameSiteOnly.checked) {
    labels.push("same-site and subdomain URLs");
  }
  else if (elements.externalOnly.checked) {
    labels.push("external URLs");
  }
  else {
    labels.push("all extracted URLs");
  }

  if (elements.filesOnly.checked) {
    labels.push("file URLs");
  }

  return labels.join(" + ");
}

function buildScopeSummary() {
  return state.records.reduce((summary, record) => {
    summary[record.siteScope] = (summary[record.siteScope] || 0) + 1;
    return summary;
  }, {});
}

function setFilterStatus(prefix = "Filters updated.", type = "info") {
  if (state.records.length === 0) {
    setStatus(`${prefix} No extracted records match the current selection.`, "warning");
    return;
  }

  const scopeSummary = buildScopeSummary();
  const summaryParts = [];

  if (scopeSummary["same-host"]) {
    summaryParts.push(`${scopeSummary["same-host"]} same-host`);
  }

  if (scopeSummary["same-site"]) {
    summaryParts.push(`${scopeSummary["same-site"]} same-site`);
  }

  if (scopeSummary.external) {
    summaryParts.push(`${scopeSummary.external} external`);
  }

  const details = summaryParts.length > 0 ? ` (${summaryParts.join(", ")})` : "";

  setStatus(`${prefix} Showing ${state.urls.length} unique URLs from ${state.records.length} extracted records${details}.`, type);
}

function buildJsonReport() {
  return {
    sourcePage: state.pageUrl,
    scannedAt: state.scannedAt,
    activeFilter: getFilterSummaryLabel(),
    uniqueUrlCount: state.urls.length,
    extractedRecordCount: state.records.length,
    records: state.records
  };
}

async function extractStructuredRecords(tabId) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const records = [];

      function cleanLabel(value) {
        return String(value || "").replace(/\s+/g, " ").trim().slice(0, 160);
      }

      function looksLikeAbsoluteUrl(value) {
        return /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value);
      }

      function looksLikeRelativeUrl(value) {
        return /^(?:\/|\.\/|\.\.\/|\?|#)/.test(value);
      }

      function resolveUrl(value, allowRelative = true) {
        const trimmed = String(value || "").trim();

        if (!trimmed) {
          return "";
        }

        try {
          if (looksLikeAbsoluteUrl(trimmed)) {
            return new URL(trimmed, document.baseURI).href;
          }

          if (allowRelative && looksLikeRelativeUrl(trimmed)) {
            return new URL(trimmed, document.baseURI).href;
          }

          return "";
        } catch {
          return "";
        }
      }

      function addRecord(url, elementType, attribute, label = "", allowRelative = true) {
        const resolvedUrl = resolveUrl(url, allowRelative);

        if (!resolvedUrl) {
          return;
        }

        records.push({
          url: resolvedUrl,
          elementType,
          attribute,
          label: cleanLabel(label)
        });
      }

      function textLabel(element) {
        return (
          element.getAttribute("aria-label") ||
          element.getAttribute("title") ||
          element.getAttribute("alt") ||
          element.textContent ||
          ""
        );
      }

      function collectAttribute(selector, attribute, elementType, labelGetter = () => "") {
        document.querySelectorAll(selector).forEach(element => {
          addRecord(
            element[attribute] || element.getAttribute(attribute),
            elementType,
            attribute,
            labelGetter(element)
          );
        });
      }

      function collectSrcset(selector, elementType, labelGetter = () => "") {
        document.querySelectorAll(selector).forEach(element => {
          const srcset = element.getAttribute("srcset") || "";

          srcset
            .split(",")
            .map(candidate => candidate.trim().split(/\s+/)[0])
            .filter(Boolean)
            .forEach(candidate => {
              addRecord(candidate, elementType, "srcset", labelGetter(element));
            });
        });
      }

      function linkElementType(element) {
        const rel = (element.rel || "").toLowerCase();

        if (rel.includes("canonical")) return "canonical";
        if (rel.includes("stylesheet")) return "stylesheet";
        if (rel.includes("icon")) return "icon";

        return "resource";
      }

      function shouldResolveMetaLabel(label) {
        return /(url|image|logo|video|audio|player|embed|stream|download|thumbnail|icon|canonical|sameas|identifier)/i.test(label);
      }

      function shouldResolveJsonPath(path) {
        return /(?:^|[.\[])(?:url|image|logo|video|audio|player|embedUrl|contentUrl|downloadUrl|thumbnailUrl|sameAs|@id|identifier)/i.test(path);
      }

      function visitJson(value, path = "json-ld") {
        if (typeof value === "string") {
          addRecord(value, "json-ld", "text", path, shouldResolveJsonPath(path));
          return;
        }

        if (Array.isArray(value)) {
          value.forEach((entry, index) => visitJson(entry, `${path}[${index}]`));
          return;
        }

        if (value && typeof value === "object") {
          Object.entries(value).forEach(([key, entry]) => visitJson(entry, `${path}.${key}`));
        }
      }

      collectAttribute("a[href]", "href", "link", element => textLabel(element));
      collectAttribute("img[src]", "src", "image", element => textLabel(element));
      collectSrcset("img[srcset]", "image", element => textLabel(element));
      collectAttribute("script[src]", "src", "script", element => element.type || "script");
      document.querySelectorAll("link[href]").forEach(element => {
        addRecord(element.href || element.getAttribute("href"), linkElementType(element), "href", element.rel || element.getAttribute("as") || "");
      });
      collectAttribute("iframe[src]", "src", "iframe", element => element.getAttribute("title") || "iframe");
      collectAttribute("form[action]", "action", "form", element => (element.method || "GET").toUpperCase());
      collectAttribute("video[src]", "src", "video", element => textLabel(element));
      collectAttribute("audio[src]", "src", "audio", element => textLabel(element));
      collectAttribute("source[src]", "src", "media-source", element => element.type || element.parentElement?.tagName?.toLowerCase() || "source");
      collectSrcset("source[srcset]", "media-source", element => element.type || element.parentElement?.tagName?.toLowerCase() || "source");

      document.querySelectorAll("meta[content]").forEach(element => {
        const label = element.getAttribute("property") || element.getAttribute("name") || element.getAttribute("itemprop") || "";

        if (!label) {
          return;
        }

        addRecord(element.getAttribute("content"), "meta", "content", label, shouldResolveMetaLabel(label));
      });

      document.querySelectorAll('script[type="application/ld+json"]').forEach(element => {
        try {
          visitJson(JSON.parse(element.textContent || ""));
        } catch {
          // Ignore malformed structured data blocks.
        }
      });

      return records;
    }
  });

  return result || [];
}

elements.extractBtn.addEventListener("click", async () => {
  elements.extractBtn.disabled = true;
  setStatus("Scanning the current tab for links, assets, and metadata...", "info");

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab?.id || !tab.url) {
      throw new Error("Could not access the active tab.");
    }

    if (!isSupportedPageUrl(tab.url)) {
      throw new Error("This page cannot be scanned. Open a regular http or https page and try again.");
    }

    const rawRecords = await extractStructuredRecords(tab.id);

    state.pageUrl = tab.url;
    state.scannedAt = new Date().toISOString();
    state.allRecords = buildStructuredRecords(rawRecords, tab.url);

    applyCurrentFilters();

    if (state.records.length === 0) {
      setStatus("Scan finished, but no extracted records matched the current filters.", "warning");
      return;
    }

    setFilterStatus("Scan complete.", "success");
  } catch (error) {
    state.pageUrl = "";
    state.scannedAt = "";
    state.allRecords = [];
    setDisplayedRecords([]);
    setStatus(error.message || "Something went wrong while extracting URLs.", "error");
  } finally {
    elements.extractBtn.disabled = false;
  }
});

elements.copyBtn.addEventListener("click", async () => {
  if (state.urls.length === 0) {
    setStatus("There are no URLs to copy yet.", "warning");
    return;
  }

  try {
    await navigator.clipboard.writeText(state.urls.join("\n"));
    setStatus(`Copied ${state.urls.length} unique URL${state.urls.length === 1 ? "" : "s"} to the clipboard.`, "success");
  } catch {
    setStatus("Clipboard access failed. Try extracting again or copy manually from the textbox.", "error");
  }
});

elements.downloadCsvBtn.addEventListener("click", () => {
  if (state.records.length === 0) {
    setStatus("There are no extracted records to export yet.", "warning");
    return;
  }

  downloadFile("url-extractor-report.csv", recordsToCsv(state.records), "text/csv;charset=utf-8");
  setStatus(`Exported ${state.records.length} extracted record${state.records.length === 1 ? "" : "s"} as CSV.`, "success");
});

elements.downloadJsonBtn.addEventListener("click", () => {
  if (state.records.length === 0) {
    setStatus("There are no extracted records to export yet.", "warning");
    return;
  }

  downloadFile("url-extractor-report.json", JSON.stringify(buildJsonReport(), null, 2), "application/json;charset=utf-8");
  setStatus(`Exported ${state.records.length} extracted record${state.records.length === 1 ? "" : "s"} as JSON.`, "success");
});

[elements.internalOnly, elements.sameSiteOnly, elements.externalOnly, elements.filesOnly].forEach(element => {
  element.addEventListener("change", () => {
    enforceExclusiveFilters(element);

    if (state.allRecords.length === 0) {
      return;
    }

    applyCurrentFilters();
    setFilterStatus("Filters updated.", "info");
  });
});

updateActionState();
updateResultMeta();
renderSummary();
