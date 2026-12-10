import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../", import.meta.url);
const catalogSrc = readFileSync(new URL("appScriptCatalogo.js", root), "utf8");
const codeSrc = readFileSync(new URL("appScript.js", root), "utf8");

function makeSheet(rows) {
  return {
    rows,
    getLastRow: () => rows.length,
    appendRow: (r) => rows.push(r),
    getRange: () => {
      const chain = { setFontWeight: () => chain, setBackground: () => chain, setFontColor: () => chain };
      return chain;
    },
    getDataRange: () => ({ getValues: () => rows.map((r) => [...r]) }),
  };
}

const COMPLETED = [
  ["TumoID", "DNI", "Location", "Workshop", "PassStatus"],
  ["1", "40111111", "Chacarita", "Photography I", "Completed"],
  ["2", "40222222", "Chacarita", "Drawing I", "Completed"],
  ["3", "40333333", "Chacarita", "Music II", "Completed"],
  ["6", "40666666", "Chacarita", "Photography I", "Failed"],
];
const ONGOING = [
  ["TumoID", "DNI", "OngoingEvent", "Music_I", "Photography_I"],
  ["4", "40444444", "Music I", "Prerequisite", "Prerequisite"],
  ["5", "40555555", "Photography II", "Prerequisite", "Completed 2026-05-01"],
];

const ALUMNOS = [
  ["ID Tumo360", "Tipo de Documento", "N° de Documento", "Estado"],
  ["7", "DNI", "40777777", "Aceptada"],
  ["8", "DNI", "40888888", "Baja"],
  ["1", "DNI", "40111111", "Aceptada"],
];

// Clock fixed before or after the enrollment deadline, so results do not depend on the run date
function clockAt(iso) {
  const fixed = Date.parse(iso);
  return class extends Date {
    constructor(...args) { super(...(args.length ? args : [fixed])); }
    static now() { return fixed; }
  };
}

function setup({ inscriptos = [], padronAvailable = true, ongoing = ONGOING, now = "2026-12-11T11:59:00-03:00" } = {}) {
  const sheet = { ...makeSheet(inscriptos.map((r) => [...r])), getName: () => "INSCRIPTOS" };
  const ctx = {
    Date: clockAt(now),
    console: { error() {} },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: () => null,
        getSheets: () => [sheet],
      }),
      openById: () => {
        if (!padronAvailable) throw new Error("no access");
        const tabs = { "WSH COMPLETED": makeSheet(COMPLETED), "ONGOING WSH": makeSheet(ongoing), BACK: makeSheet(ALUMNOS) };
        return { getSheetByName: (n) => tabs[n] || null };
      },
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
    ContentService: {
      MimeType: { JSON: "json" },
      createTextOutput: (s) => ({ setMimeType() { return this; }, content: s }),
    },
  };
  vm.createContext(ctx);
  vm.runInContext(catalogSrc, ctx);
  vm.runInContext(codeSrc, ctx);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).content);
  const get = () => JSON.parse(ctx.doGet({ parameter: {} }).content);
  return { ctx, sheet, post, get };
}

const base = { nombre: "Estudiante Prueba", correo: "estudiante@tumo.world" };
const FOTO = "tu-celular-tu-camara-profesional-1";
const LETTERING = "taller-de-lettering-1";
const PORTADAS = "ilustradores-de-portadas-1";

test("should fail closed and write nothing when the padron cannot be read", () => {
  const { post, sheet } = setup({ padronAvailable: false });
  const r = post({ ...base, dni: "40111111", comisionId: LETTERING });
  assert.equal(r.status, "padron_no_disponible");
  assert.equal(sheet.rows.length, 0);
});

test("should reject when the DNI is not in the padron", () => {
  const { post } = setup();
  assert.equal(post({ ...base, dni: "39999999", comisionId: LETTERING }).status, "dni_no_encontrado");
});

test("should accept any padron student when the lab has no requirement", () => {
  const { post, sheet } = setup();
  const r = post({ ...base, dni: "40444444", comisionId: LETTERING });
  assert.equal(r.status, "ok");
  assert.equal(sheet.rows.length, 2);
  assert.equal(sheet.rows[1][8], LETTERING);
  assert.equal(sheet.rows[1][5], "Mar 15 y Mié 16");
});

test("should keep a student in the padron when their only completed-sheet row did not pass", () => {
  // Arrange
  const { post } = setup();

  // Act
  const sinRequisito = post({ ...base, dni: "40666666", comisionId: LETTERING });
  const conRequisito = post({ ...base, dni: "40666666", comisionId: "fotomontaje-con-photoshop-1" });

  // Assert
  assert.equal(sinRequisito.status, "ok");
  assert.equal(conRequisito.status, "requisito_no_cumplido");
});

test("should report the missing requirement when an accepted student has no workshop record", () => {
  // Arrange
  const { post } = setup();

  // Act
  const sinRequisito = post({ ...base, dni: "40777777", comisionId: LETTERING });
  const conRequisito = post({ ...base, dni: "40777777", comisionId: FOTO });

  // Assert
  assert.equal(sinRequisito.status, "ok");
  assert.equal(conRequisito.status, "requisito_no_cumplido");
});

test("should reject when the student is only in the admissions sheet with an inactive estado", () => {
  const { post } = setup();
  assert.equal(post({ ...base, dni: "40888888", comisionId: LETTERING }).status, "dni_no_encontrado");
});

test("should reject when the student lacks the required level I", () => {
  const { post } = setup();
  assert.equal(post({ ...base, dni: "40222222", comisionId: FOTO }).status, "requisito_no_cumplido");
});

test("should accept when the required workshop is ongoing", () => {
  const { post } = setup();
  assert.equal(post({ ...base, dni: "40444444", comisionId: "samples-1" }).status, "ok");
});

test("should reject when the ongoing workshop is not the required one", () => {
  const { post } = setup();
  assert.equal(post({ ...base, dni: "40444444", comisionId: FOTO }).status, "requisito_no_cumplido");
  assert.equal(post({ ...base, dni: "40444444", comisionId: PORTADAS }).status, "requisito_no_cumplido");
});

test("should match every required workshop by its name in OngoingEvent", () => {
  const names = ["Game Development I", "Music I", "Photography I", "Drawing I", "Programming I", "3D Modeling I"];
  const { ctx } = setup();
  const keys = new Set(Object.values(ctx.CATALOGO).flatMap((c) => c.requisitos));
  assert.deepEqual([...keys].sort(), names.map((n) => ctx.workshopKey(n)).sort());
});

test("should fail closed when the ongoing sheet has no OngoingEvent column", () => {
  const { post } = setup({ ongoing: [["TumoID", "DNI", "Music_I"], ["4", "40444444", "Completed"]] });
  assert.equal(post({ ...base, dni: "40444444", comisionId: LETTERING }).status, "padron_no_disponible");
});

test("should still register a student whose OngoingEvent is empty", () => {
  const { post } = setup({ ongoing: [["TumoID", "DNI", "OngoingEvent", "Music_I"], ["4", "40444444", "", "Prerequisite Done"]] });
  assert.equal(post({ ...base, dni: "40444444", comisionId: LETTERING }).status, "ok");
  assert.equal(post({ ...base, dni: "40444444", comisionId: "samples-1" }).status, "requisito_no_cumplido");
});

test("should accept when level I is marked Completed in the ongoing sheet", () => {
  const { post } = setup();
  assert.equal(post({ ...base, dni: "40555555", comisionId: FOTO }).status, "ok");
});

test("should accept when the student completed level II of the workshop", () => {
  const { post } = setup();
  assert.equal(post({ ...base, dni: "40333333", comisionId: "samples-1" }).status, "ok");
});

test("should accept only Drawing I when enrolling in Ilustradores de portadas", () => {
  // Arrange
  const { post } = setup();

  // Act
  const conDibujo = post({ ...base, dni: "40222222", comisionId: PORTADAS });
  const conFoto = post({ ...base, dni: "40111111", comisionId: PORTADAS });

  // Assert
  assert.equal(conDibujo.status, "ok");
  assert.equal(conFoto.status, "requisito_no_cumplido");
});

test("should reject when the student already has another comision of the same lab", () => {
  const { post } = setup();
  assert.equal(post({ ...base, dni: "40111111", comisionId: FOTO }).status, "ok");
  assert.equal(post({ ...base, dni: "40111111", comisionId: "tu-celular-tu-camara-profesional-2" }).status, "ya_inscripto");
});

// Labs without requirements, from both weeks, one comision each
const SIN_REQUISITO = [
  "photozine-1", "tumo-sims-1", LETTERING, "hackea-al-chatbot-2", "edicion-de-trailers-1",
  "desarrollo-de-proyectos-1", "creacion-de-mundos-im-posibles-1", "laboratorio-de-inventos-1",
  "texturizado-de-objetos-1", "arma-tu-cv-web-1", "computer-vision-1", "hackathon-ia-3",
];

test("should reject an eleventh lab when the student already has ten", () => {
  const { post } = setup();
  for (const id of SIN_REQUISITO.slice(0, 10)) assert.equal(post({ ...base, dni: "40111111", comisionId: id }).status, "ok");
  assert.equal(post({ ...base, dni: "40111111", comisionId: SIN_REQUISITO[10] }).status, "limite_alcanzado");
});

test("should use catalog cupo and requirements when the client sends maxCupos or workshopKeys", () => {
  const full = Array.from({ length: 14 }, (_, i) => [new Date(), "X", `5000000${i}`, "x@tumo.world", "Tu celular", "Lun 14", "9 a 12 h", "Fotografía", FOTO]);
  const { post } = setup({ inscriptos: [["h"], ...full] });
  const r = post({ ...base, dni: "40111111", comisionId: FOTO, maxCupos: 999 });
  assert.equal(r.status, "no_disponible");
  const { post: post2 } = setup();
  assert.equal(post2({ ...base, dni: "40222222", comisionId: FOTO, workshopKeys: ["drawing"] }).status, "requisito_no_cumplido");
});

test("should reject when the comision is unknown or the email is not from TUMO", () => {
  const { post } = setup();
  assert.equal(post({ ...base, dni: "40111111", comisionId: "no-existe" }).status, "error");
  assert.equal(post({ ...base, correo: "a@gmail.com", dni: "40111111", comisionId: LETTERING }).status, "error");
  assert.equal(post({ ...base, dni: "40111111", comisionId: "toString" }).status, "error");
});

test("should return counts per comision without personal data when GET is called", () => {
  const { post, get } = setup();
  post({ ...base, dni: "40444444", comisionId: LETTERING });
  const r = get();
  assert.deepEqual(r.counts, { [LETTERING]: 1 });
  assert.equal(JSON.stringify(r).includes("40444444"), false);
});

test("should list enrollments only when DNI and correo match", () => {
  const { post } = setup();
  post({ ...base, dni: "40444444", comisionId: LETTERING });
  const ok = post({ accion: "consulta", dni: "40.444.444", correo: "ESTUDIANTE@tumo.world" });
  assert.equal(ok.inscripciones.length, 1);
  assert.equal(ok.inscripciones[0].dias, "Mar 15 y Mié 16");
  const wrong = post({ accion: "consulta", dni: "40444444", correo: "otro@tumo.world" });
  assert.equal(wrong.inscripciones.length, 0);
});

const SEMANA_9 = ["photozine-1", "computer-vision-1", "cine-y-musica-diseno-sonoro-1", "tumo-sims-1"];

test("should enroll any padron student in the week 9-10 labs, with cupo 18 and no requirements", () => {
  for (const id of SEMANA_9) {
    const { post } = setup();
    const r = post({ ...base, dni: "40777777", comisionId: id });
    assert.equal(r.status, "ok");
    assert.equal(r.maxParticipantes, 18);
    assert.equal(r.horario, "12 a 16 h");
  }
});

test("should reject the 19th student of a week 9-10 lab", () => {
  const full = Array.from({ length: 18 }, (_, i) => [new Date(), "X", `5000${1000 + i}`, "x@tumo.world", "Photozine", "Mié 9", "12 a 16 h", "", "photozine-1"]);
  const { post } = setup({ inscriptos: [["h"], ...full] });
  assert.equal(post({ ...base, dni: "40777777", comisionId: "photozine-1" }).status, "no_disponible");
});

test("should allow ten labs in total and reject an eleventh in either week", () => {
  const { post, sheet } = setup();
  const enroll = (comisionId) => post({ ...base, dni: "40777777", comisionId }).status;
  for (const id of SIN_REQUISITO.slice(0, 10)) assert.equal(enroll(id), "ok");
  assert.equal(enroll("computer-vision-1"), "limite_alcanzado");
  assert.equal(enroll("hackathon-ia-1"), "limite_alcanzado");
  assert.equal(sheet.rows.length, 11);
});

test("should reject another lab when the student already had more than ten", () => {
  const rows = SIN_REQUISITO.slice(0, 11).map((id) => [new Date(), "X", "40777777", "x@tumo.world", id, "", "", "", id]);
  const { post } = setup({ inscriptos: [["h"], ...rows] });
  assert.equal(post({ ...base, dni: "40777777", comisionId: "cine-y-musica-diseno-sonoro-1" }).status, "limite_alcanzado");
});

test("should count rows with an unknown comision", () => {
  const old = Array.from({ length: 10 }, (_, i) => `viejo-${i}`).map((id) => [new Date(), "X", "40777777", "x@tumo.world", id, "", "", "", id]);
  const { post } = setup({ inscriptos: [["h"], ...old] });
  assert.equal(post({ ...base, dni: "40777777", comisionId: "photozine-1" }).status, "limite_alcanzado");
  assert.equal(post({ ...base, dni: "40777777", comisionId: LETTERING }).status, "limite_alcanzado");
});

test("should allow both movies of the 2x1, each using one of the ten places", () => {
  const { post, sheet } = setup();
  const enroll = (comisionId) => post({ ...base, dni: "40777777", comisionId }).status;
  assert.equal(enroll("cine-2x1-despues-de-un-buen-dia"), "ok");
  assert.equal(enroll("cine-2x1-despues-de-un-buen-dia"), "ya_inscripto");
  assert.equal(enroll("cine-2x1-todo-el-ano-es-navidad"), "ok");
  assert.equal(sheet.rows[2][4], "2x1: Miércoles de Cine - Todo el año es Navidad");
  for (const id of SIN_REQUISITO.slice(0, 8)) assert.equal(enroll(id), "ok");
  assert.equal(enroll(SIN_REQUISITO[8]), "limite_alcanzado");
});

test("should reject every enrollment from Friday 11 December at 12 h", () => {
  const antes = setup({ now: "2026-12-11T11:59:59-03:00" });
  assert.equal(antes.post({ ...base, dni: "40444444", comisionId: LETTERING }).status, "ok");
  const { post, sheet } = setup({ now: "2026-12-11T12:00:00-03:00" });
  assert.equal(post({ ...base, dni: "40444444", comisionId: LETTERING }).status, "inscripciones_cerradas");
  assert.equal(sheet.rows.length, 0);
});
