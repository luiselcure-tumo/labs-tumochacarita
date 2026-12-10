import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const DNI = "40111111";

function load(saved) {
  const items = saved.map((s) => ({ dni: DNI, ...s }));
  const ctx = { window: {}, localStorage: { getItem: () => JSON.stringify(items), setItem() {} } };
  vm.createContext(ctx);
  vm.runInContext(read("config.js"), ctx);
  vm.runInContext(read("data_de_labs.js"), ctx);
  const labs = ctx.processRawLabs(ctx.window.RAW_DATA_DE_LABS);
  return { ctx, labs };
}

function countFor(saved) {
  return load(saved).ctx.getInscripcionesCountByDNI(DNI);
}

const W9 = [{ comisionId: "photozine-1", dias: "Mié 9" }, { comisionId: "tumo-sims-1", dias: "Jue 10" }];
const W14 = [{ comisionId: "taller-de-lettering-1", dias: "Mar 15 y Mié 16" }];

test("should count the local enrollments of both weeks", () => {
  assert.equal(countFor([...W9, ...W14]), 3);
  assert.equal(countFor([W9[0], ...W14]), 2);
});

test("should count a local enrollment with an unknown comision", () => {
  assert.equal(countFor([{ comisionId: "macrofotografia-1", dias: "Mié 16" }, { comisionId: "viejo-1" }]), 2);
});

test("should ignore local enrollments of another DNI", () => {
  assert.equal(countFor([{ ...W9[0], dni: "40999999" }]), 0);
});

test("should tell the movies of the 2x1 apart when checking a repeated local enrollment", () => {
  const id = "cine-2x1-despues-de-un-buen-dia";
  const { ctx, labs } = load([{ comisionId: id, labId: id }]);
  const [first, second] = labs.find((l) => l.id === "cine-2x1").comisiones;
  assert.equal(ctx.isAlreadyInscripto(DNI, first.labId), true);
  assert.equal(ctx.isAlreadyInscripto(DNI, second.labId), false);
  assert.equal(countFor([{ comisionId: id }]), 1);
});

test("should share the lab id between the comisiones of any other lab", () => {
  const { labs } = load([]);
  for (const lab of labs.filter((l) => l.id !== "cine-2x1")) {
    for (const c of lab.comisiones) assert.equal(c.labId, lab.id);
  }
});

test("should close enrollment from Friday 11 December at 12 h Argentina time", () => {
  const { ctx } = load([]);
  assert.equal(ctx.inscripcionesCerradas(Date.parse("2026-12-11T11:59:59-03:00")), false);
  assert.equal(ctx.inscripcionesCerradas(Date.parse("2026-12-11T12:00:00-03:00")), true);
  assert.equal(ctx.inscripcionesCerradas(Date.parse("2026-12-11T15:00:00Z")), true);
});
