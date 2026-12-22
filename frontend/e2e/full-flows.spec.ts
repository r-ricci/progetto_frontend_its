import { expect, test } from "@playwright/test";

async function login(page: import("@playwright/test").Page, username: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Nome utente").fill(username);
  await page.getByLabel("Password").fill("TestSchool-2026!");
  await page.getByRole("button", { name: "Accedi" }).click();
  await expect(page).toHaveURL(/\/app\/orario/);
}

async function signOut(page: import("@playwright/test").Page): Promise<void> {
  await page.getByRole("button", { name: "Esci" }).click();
  await expect(page).toHaveURL(/\/login/);
}

test("full frontend flow: login, setup, timetable, rollover and archive", async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept());

  await login(page, "test-admin-1");

  await page.getByRole("link", { name: "Anagrafiche" }).click();
  await page.getByRole("button", { name: "Strumenti" }).click();
  await page.getByLabel("Nome").fill("Pianoforte E2E");
  await page.getByLabel("Richiede un pianoforte").check();
  await page.getByRole("button", { name: "Aggiungi elemento" }).click();
  await expect(page.getByText("Pianoforte E2E", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Aule" }).click();
  await page.getByLabel("Nome").fill("Aula E2E");
  await page.getByLabel("Pianoforte presente").check();
  await page.getByRole("button", { name: "Aggiungi elemento" }).click();
  await expect(page.getByText("Aula E2E", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Insegnanti" }).click();
  await page.getByLabel("Nome").fill("Insegnante E2E");
  await page.getByRole("button", { name: "Aggiungi elemento" }).click();
  await expect(page.getByText("Insegnante E2E", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Allievi" }).click();
  await page.getByLabel("Nome").fill("Allievo E2E");
  await page.getByLabel("Strumento principale").selectOption({ label: "Pianoforte E2E" });
  await page.getByRole("button", { name: "Aggiungi elemento" }).click();
  await expect(page.getByText("Allievo E2E", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Calendario" }).click();
  const monday = page.locator(".hours-row").first();
  await monday.getByLabel("Apertura").fill("09:00");
  await monday.getByLabel("Chiusura").fill("18:00");
  await monday.getByRole("button", { name: "Salva" }).click();
  await expect(page.getByText("Orario di Lunedì aggiornato.", { exact: false })).toBeVisible();

  await page.getByRole("link", { name: "Orario", exact: true }).click();
  const lessonEditor = page.locator("#lesson-editor");
  await lessonEditor.getByLabel("Giorno").selectOption("1");
  await lessonEditor.getByLabel("Inizio").fill("10:00");
  await lessonEditor.getByLabel("Fine").fill("10:30");
  await lessonEditor.getByLabel("Allievo").selectOption({ label: "Allievo E2E" });
  await lessonEditor.getByLabel("Insegnante").selectOption({ label: "Insegnante E2E" });
  await lessonEditor.getByLabel("Strumento").selectOption({ label: "Pianoforte E2E" });
  await lessonEditor.getByLabel("Aula").selectOption({ label: "Aula E2E" });
  await page.getByRole("button", { name: "Aggiungi all'orario" }).click();
  await expect(page.getByText("1 lezioni", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Cambio annata" }).click();
  await page.getByRole("button", { name: "Conferma orario completo" }).click();
  await signOut(page);

  await login(page, "test-admin-2");
  await page.getByRole("link", { name: "Cambio annata" }).click();
  await page.getByRole("button", { name: "Conferma orario completo" }).click();
  await signOut(page);

  await login(page, "test-admin-3");
  await page.getByRole("link", { name: "Cambio annata" }).click();
  await page.getByRole("button", { name: "Conferma orario completo" }).click();
  await expect(page.getByText("Completato", { exact: true })).toBeVisible();

  await page.getByLabel("Codice annata").fill("2027-2028");
  await page.getByLabel("Data di inizio").fill("2027-09-01");
  await page.getByLabel("Data di fine").fill("2028-06-30");
  await page.getByRole("button", { name: "Crea e attiva annata" }).click();
  await expect(page.getByText("Annata 2027-2028 creata e attivata.", { exact: false })).toBeVisible();

  await page.getByLabel("Seleziona annata scolastica").selectOption("2026-2027");
  await expect(page.getByText("Consultazione in sola lettura.", { exact: false })).toBeVisible();
  await expect(page.getByText("Annata scolastica 2026-2027", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Aggiungi elemento" })).toHaveCount(0);

  await page.getByLabel("Seleziona annata scolastica").selectOption("2027-2028");
  await expect(page.getByText("Anno scolastico 2027-2028", { exact: true })).toBeVisible();
});
