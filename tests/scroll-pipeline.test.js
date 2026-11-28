const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SCRIPT = path.join(__dirname, "..", "assets", "js", "script.js");

function makeClassList() {
  const values = new Set();
  return {
    values,
    add: (name) => values.add(name),
    remove: (name) => values.delete(name),
    contains: (name) => values.has(name),
    toggle: (name, force) => {
      const shouldAdd = force === undefined ? !values.has(name) : Boolean(force);
      if (shouldAdd) values.add(name);
      else values.delete(name);
      return shouldAdd;
    },
  };
}

function makeElement() {
  return {
    classList: makeClassList(),
    style: {},
    listeners: {},
    addEventListener(type, handler) {
      (this.listeners[type] ||= []).push(handler);
    },
    getBoundingClientRect: () => ({ top: 1000 }),
  };
}

/** Runs the browser script against a minimal DOM stub and returns its controls. */
function loadScript() {
  const elements = new Map();
  const namesBySelector = {
    "[data-navbar]": "navbar",
    "[data-menu-toggle-btn]": "menuToggleBtn",
    "[data-header]": "header",
    "[data-back-top-btn]": "backTopBtn",
    "[data-search-btn]": "searchBtn",
    "[data-search-container]": "searchContainer",
    "[data-search-submit-btn]": "searchSubmitBtn",
    "[data-search-close-btn]": "searchCloseBtn",
    "[data-delivery-boy]": "deliveryBoy",
  };
  for (const selector of Object.keys(namesBySelector)) {
    elements.set(selector, makeElement());
  }
  const navLinks = [makeElement(), makeElement()];
  const frames = [];
  const scrollListeners = [];

  const document = {
    body: { classList: makeClassList() },
    querySelector: (selector) => elements.get(selector) || makeElement(),
    querySelectorAll: (selector) => (selector === "[data-nav-link]" ? navLinks : []),
  };
  const window = {
    scrollY: 0,
    addEventListener(type, handler, options) {
      if (type === "scroll") scrollListeners.push({ handler, options });
    },
    requestAnimationFrame: (callback) => {
      frames.push(callback);
      return frames.length;
    },
  };

  vm.runInNewContext(fs.readFileSync(SCRIPT, "utf8"), { window, document, console });

  const scroll = (y) => {
    window.scrollY = y;
    for (const { handler } of scrollListeners) handler();
  };
  const flush = () => {
    const queued = frames.splice(0, frames.length);
    for (const callback of queued) callback();
    return queued.length;
  };
  const el = (name) => {
    for (const [selector, value] of Object.entries(namesBySelector)) {
      if (value === name) return elements.get(selector);
    }
    throw new Error(`Unknown element: ${name}`);
  };

  return { scroll, flush, el, scrollListeners, frames, window };
}

test("registers exactly one passive scroll listener", () => {
  const ctx = loadScript();
  assert.equal(ctx.scrollListeners.length, 1);
  assert.equal(ctx.scrollListeners[0].options.passive, true);
});

test("scroll updates are deferred to an animation frame", () => {
  const ctx = loadScript();
  ctx.scroll(150);
  assert.equal(ctx.el("header").classList.contains("active"), false);
  assert.equal(ctx.flush(), 1);
  assert.equal(ctx.el("header").classList.contains("active"), true);
  assert.equal(ctx.el("backTopBtn").classList.contains("active"), true);
});

test("several scroll ticks in one frame coalesce into one update", () => {
  const ctx = loadScript();
  ctx.scroll(120);
  ctx.scroll(300);
  ctx.scroll(500);
  assert.equal(ctx.frames.length, 1);
  assert.equal(ctx.flush(), 1);
  assert.equal(ctx.el("header").classList.contains("active"), true);
});

test("scrolling back to the top removes the active classes", () => {
  const ctx = loadScript();
  ctx.scroll(200);
  ctx.flush();
  ctx.scroll(0);
  ctx.flush();
  assert.equal(ctx.el("header").classList.contains("active"), false);
  assert.equal(ctx.el("backTopBtn").classList.contains("active"), false);
});

test("delivery boy moves only while its section is on screen", () => {
  const ctx = loadScript();
  ctx.el("deliveryBoy").getBoundingClientRect = () => ({ top: 300 });

  ctx.scroll(200);
  ctx.flush();
  assert.equal(ctx.el("deliveryBoy").style.transform, "translateX(-79px)");

  ctx.scroll(260);
  ctx.flush();
  assert.equal(ctx.el("deliveryBoy").style.transform, "translateX(-78px)");

  ctx.scroll(300);
  ctx.el("deliveryBoy").getBoundingClientRect = () => ({ top: 900 });
  ctx.flush();
  assert.equal(ctx.el("deliveryBoy").style.transform, "translateX(-78px)");
});

test("layout is read once per frame, not once per listener", () => {
  const ctx = loadScript();
  let reads = 0;
  ctx.el("deliveryBoy").getBoundingClientRect = () => {
    reads++;
    return { top: 300 };
  };
  ctx.scroll(100);
  ctx.scroll(120);
  ctx.scroll(140);
  ctx.flush();
  assert.equal(reads, 1);
});
