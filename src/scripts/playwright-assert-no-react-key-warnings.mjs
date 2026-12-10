/**
 * Shared Playwright helper: fail on React duplicate-key warnings / page errors.
 * Ignores benign resource 404s (favicon / source maps) and React DevTools noise.
 */

function isBenignConsoleNoise(text) {
  return /Download the React DevTools|third-party cookie|net::ERR_|Failed to load resource: the server responded with a status of 404|favicon\.ico|sourcemap|SourceMap/i.test(
    text,
  );
}

function isDuplicateKeyWarning(text) {
  return /Encountered two children with the same key|Each child in a list should have a unique ["']key["']/i.test(
    text,
  );
}

export function attachReactConsoleGuards(page, bucket) {
  page.on("console", (msg) => {
    const text = msg.text();
    const type = msg.type();
    if (isBenignConsoleNoise(text)) return;
    if (isDuplicateKeyWarning(text)) {
      bucket.push({ type, text });
      return;
    }
    if (type === "error") {
      bucket.push({ type, text });
    }
  });
  page.on("pageerror", (err) => {
    bucket.push({ type: "pageerror", text: err.message });
  });
}

export function assertNoReactConsoleIssues(bucket, where) {
  const dup = bucket.find((e) => isDuplicateKeyWarning(e.text));
  if (dup) {
    throw new Error(`react_duplicate_key_on_${where}:${dup.text.slice(0, 240)}`);
  }
  const err = bucket.find(
    (e) => e.type === "error" || e.type === "pageerror",
  );
  if (err) {
    throw new Error(`console_error_on_${where}:${err.text.slice(0, 240)}`);
  }
}

export async function assertCleanRoute(page, url, where) {
  const bucket = [];
  const onConsole = (msg) => {
    const text = msg.text();
    const type = msg.type();
    if (isBenignConsoleNoise(text)) return;
    if (isDuplicateKeyWarning(text)) {
      bucket.push({ type, text });
      return;
    }
    if (type === "error") {
      bucket.push({ type, text });
    }
  };
  const onPageError = (err) => {
    bucket.push({ type: "pageerror", text: err.message });
  };
  page.on("console", onConsole);
  page.on("pageerror", onPageError);
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(800);
    assertNoReactConsoleIssues(bucket, where);
  } finally {
    page.off("console", onConsole);
    page.off("pageerror", onPageError);
  }
}
