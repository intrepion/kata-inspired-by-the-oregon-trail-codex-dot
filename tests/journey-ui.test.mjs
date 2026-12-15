import { afterEach, expect, test, vi } from "vitest";
import { JSDOM } from "jsdom";
import { act, encodeSave, newJourney } from "../src/game";

const key = "long-lantern-save-v1";
let dom;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  dom?.window.close();
});

async function openJourney({ saved, readDenied = false } = {}) {
  vi.resetModules();
  dom = new JSDOM('<div id="app"></div>', { url: "http://127.0.0.1/" });
  const { window } = dom;
  const { document, localStorage } = window;
  if (saved)
    localStorage.setItem(
      key,
      typeof saved === "string" ? saved : encodeSave(saved),
    );
  const blocked = () => {
    throw new window.DOMException("Storage blocked", "SecurityError");
  };
  if (readDenied)
    vi.spyOn(window.Storage.prototype, "getItem").mockImplementation(blocked);
  window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.stubGlobal("document", document);
  vi.stubGlobal("localStorage", localStorage);
  await import("../src/main");
  const $ = (s) => document.querySelector(s);
  return {
    $,
    document,
    click(s) {
      $(s).click();
    },
    text(s) {
      return $(s).textContent;
    },
    change(s, value) {
      $(s).value = value;
      $(s).dispatchEvent(new window.Event("change", { bubbles: true }));
    },
    state() {
      return JSON.parse(localStorage.getItem(key));
    },
    blockWrite() {
      vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(blocked);
    },
  };
}

const underway = (fields) => ({
  ...act(newJourney(), { type: "start" }),
  ...fields,
});

test("seed validation, outfitting, saved supplies, and accessible focus survive a redraw", async () => {
  const j = await openJourney();
  expect(j.text("#decision-title")).toMatch(/small beginning/i);
  const invalid = vi.spyOn(
    dom.window.HTMLInputElement.prototype,
    "reportValidity",
  );
  j.$("#seed").value = "-2";
  j.click("#apply-seed");
  expect(invalid).toHaveBeenCalledOnce();
  j.$("#seed").value = "987";
  j.click("#apply-seed");
  expect(j.state().seed).toBe(987);
  expect(j.document.activeElement.id).toBe("seed");
  j.$("#journal").open = true;
  j.$("#instructions").open = true;
  j.$("#buy-food").focus();
  j.click("#buy-food");
  expect(j.state()).toMatchObject({ food: 220, money: 63 });
  expect(j.document.activeElement.id).toBe("buy-food");
  expect(j.$("#journal").open).toBe(true);
  expect(j.$("#instructions").open).toBe(true);
  j.$("#start").focus();
  j.click("#start");
  expect(j.state().status).toBe("traveling");
  expect(j.document.activeElement.id).toBe("decision-title");
  j.change("#pace", "brisk");
  j.change("#rations", "generous");
  expect(j.text(".preview")).toMatch(
    /8 food.*−2 pace health.*\+1 ration health/,
  );
  j.click("#travel");
  expect(j.state().miles).toBeGreaterThan(0);
  expect(j.text(".journal")).toMatch(/traveled/i);
});

test("settlement supplies and camp actions reflect shortages and the weakest traveler", async () => {
  const saved = underway({
    miles: 160,
    visited: [0, 1],
    market: true,
    food: 24,
    wagon: 25,
  });
  saved.party[0].health = 10;
  saved.party[1].health = 40;
  saved.party[2].health = 0;
  const j = await openJourney({ saved });
  expect(j.text("#decision-title")).toBe("Copper Hollow");
  expect(j.text(".party")).toMatch(/Frail.*Weary.*Remembered/);
  expect(j.document.querySelectorAll(".supply.low")).toHaveLength(2);
  j.click("#buy-parts");
  expect(j.state().parts).toBe(4);
  j.click("#heal");
  expect(j.state().party[0].health).toBe(30);
  j.click("#repair");
  expect(j.state().wagon).toBe(53);
  j.click("#rest");
  expect(j.state().party[0].health).toBe(42);
  j.click("#forage");
  expect(j.text(".latest")).toMatch(/Foraged/);
});

test.each([
  ["axle", { parts: 0 }, /axle/i],
  ["stranger", { food: 11 }, /lantern in the dusk/i],
  ["fever", { medicine: 0 }, /uneasy night/i],
])(
  "unaffordable %s help is disabled without blocking the alternative",
  async (id, fields, title) => {
    const j = await openJourney({
      saved: underway({ ...fields, pending: { kind: "event", id } }),
    });
    expect(j.text("#decision-title")).toMatch(title);
    expect(j.$("#choice-0").disabled).toBe(true);
    expect(j.$("#travel")).toBeNull();
    j.click("#choice-1");
    expect(j.state().pending).toBeNull();
    expect(j.state().day).toBe(1);
  },
);

test("resolved orchard keeps the day and updates provisions", async () => {
  const j = await openJourney({
    saved: underway({ pending: { kind: "event", id: "orchard" } }),
  });
  expect(j.$("#choice-0").disabled).toBe(false);
  j.click("#choice-0");
  expect(j.state()).toMatchObject({ food: 200, day: 1, pending: null });
});

test("river prices, storm risk, and safe passage are shown before choosing", async () => {
  const start = {
    miles: 280,
    pending: { kind: "river", id: 2 },
    visited: [0, 1],
  };
  const j = await openJourney({ saved: underway(start) });
  expect(j.text("#decision-title")).toBe("Glasswater River");
  expect(j.text("#cross-ford")).toMatch(/30% accident risk/);
  expect(j.$("#cross-float").disabled).toBe(false);
  j.click("#cross-ferry");
  expect(j.state()).toMatchObject({
    money: 57,
    day: 2,
    pending: null,
    visited: [0, 1, 2],
  });
});

test("the free ford remains available if paid river options cannot be used", async () => {
  const start = {
    miles: 280,
    pending: { kind: "river", id: 2 },
    visited: [0, 1],
    money: 0,
    parts: 0,
    weather: "Storm",
  };
  const j = await openJourney({ saved: underway(start) });
  expect(j.$("#cross-ferry").disabled).toBe(true);
  expect(j.$("#cross-float").disabled).toBe(true);
  expect(j.text("#cross-ford")).toMatch(/45% accident risk/);
  j.click("#cross-ford");
  expect(j.state()).toMatchObject({
    money: 0,
    day: 2,
    pending: null,
    visited: [0, 1, 2],
  });
});

test.each(["arrived", "failed"])(
  "the saved %s ending restores and can be restarted, but only after confirmation",
  async (status) => {
    const won = status === "arrived";
    const j = await openJourney({
      saved: underway({
        status,
        seed: 81,
        miles: won ? 720 : 0,
        wagon: won ? 45 : 0,
        visited: won ? [0, 1, 2, 3, 4, 5, 6] : [0],
        ending: "A memory of <home> & all who traveled.",
      }),
    });
    expect(j.text("#decision-title")).toMatch(
      won ? /lights of home/i : /lantern goes quiet/i,
    );
    expect(j.text(".notice")).toMatch(/journey has been resumed/i);
    expect(j.text(".ending")).toContain(
      "A memory of <home> & all who traveled.",
    );
    expect(j.$(".ending home")).toBeNull();
    j.click("#new-ending");
    expect(j.$("#restart-dialog").open).toBe(true);
    j.click("#cancel-restart");
    expect(j.$("#restart-dialog").open).toBe(false);
    expect(j.text(".ending")).toContain(
      "A memory of <home> & all who traveled.",
    );
    j.click("#restart");
    j.click("#confirm-restart");
    expect(j.state()).toMatchObject({ seed: 81, status: "outfitting" });
    expect(j.text(".notice")).toMatch(/fresh wagon/i);
    expect(j.document.activeElement.id).toBe("start");
  },
);

test("invalid saves recover and new actions work with denied writes", async () => {
  const j = await openJourney({ saved: "{truncated" });
  expect(j.text(".notice")).toMatch(/could not be validated/i);
  j.blockWrite();
  j.click("#start");
  expect(j.text(".notice")).toMatch(/local saving is unavailable/i);
  expect(j.text("#decision-title")).toBe("Follow the horizon.");
  expect(j.state).toThrow(SyntaxError);
});

test("a blocked save read still renders a fresh wagon", async () => {
  const j = await openJourney({ readDenied: true });
  expect(j.text(".save-status")).toBe("Saving unavailable");
  expect(j.text("#decision-title")).toMatch(/small beginning/i);
});

test("the trail notice switches from a worn wagon to a low pantry after repairs", async () => {
  const j = await openJourney({ saved: underway({ wagon: 25, food: 28 }) });
  expect(j.text("body")).toContain("Listen to the wheels.");
  j.click("#repair");
  expect(j.state()).toMatchObject({ wagon: 53, food: 22, parts: 2 });
  expect(j.text("body")).toContain("The pantry grows quiet.");
  expect(j.text("body")).not.toContain("Listen to the wheels.");
});
