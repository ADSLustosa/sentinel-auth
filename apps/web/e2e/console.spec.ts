import { execFileSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";

// Um usuário novo por execução: os testes não dependem de dados anteriores.
const email = `e2e-${randomBytes(4).toString("hex")}@example.com`;
const password = "correct horse battery staple 42";

/** TOTP (RFC 6238) calculado no teste, como o app autenticador faria. */
function totp(secret: string, offset = 0): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, "0");
  }
  const key = Buffer.from(
    (bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset));
  const mac = createHmac("sha1", key).update(counter).digest();
  const index = (mac.at(-1) ?? 0) & 0x0f;
  return String((mac.readUInt32BE(index) & 0x7fffffff) % 1_000_000).padStart(
    6,
    "0",
  );
}

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

let secret = "";
// Cada código TOTP vale uma vez; depois dos dois primeiros, os testes usam
// códigos de recuperação para não depender do relógio.
let recoveryCodes: string[] = [];

test.describe
  .serial("security console", () => {
    test("creates an account and signs in", async ({ page }) => {
      await page.goto("/");
      await page.getByRole("button", { name: "Create an account" }).click();
      await page.getByLabel("Email").fill(email);
      await page.getByLabel("Password").fill(password);
      await page.getByRole("button", { name: "Create account" }).click();
      await expect(page.getByText("the account is ready")).toBeVisible();

      await signIn(page);
      await expect(
        page.getByText("Only a password protects this account"),
      ).toBeVisible();
      await expect(page.getByText(email)).toBeVisible();
    });

    test("turns on the authenticator app and shows recovery codes once", async ({
      page,
    }) => {
      await signIn(page);
      const card = page.locator("section", { hasText: "Authenticator app" });
      await card.getByLabel("Confirm your password").fill(password);
      await card.getByRole("button", { name: "Set up" }).click();
      secret = (await card.locator("code.secret").textContent()) ?? "";
      expect(secret).toMatch(/^[A-Z2-7]{32}$/);

      await card.getByLabel("Code shown in the app").fill(totp(secret));
      await card.getByRole("button", { name: "Turn on" }).click();
      await expect(card.locator("ol.codes li")).toHaveCount(10);
      recoveryCodes = await card.locator("ol.codes code").allTextContents();
      await expect(page.getByText("Two-step protection is on")).toBeVisible();
    });

    test("asks for the second factor at the next sign-in", async ({ page }) => {
      await signIn(page);
      await expect(page.getByText("Two-step verification")).toBeVisible();
      await page.getByLabel("Code").fill(totp(secret, 1));
      await page.getByRole("button", { name: "Verify" }).click();
      await expect(page.getByText("Two-step protection is on")).toBeVisible();
    });

    test("adds a passkey and signs in with it, without a password", async ({
      page,
    }) => {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
        },
      });

      await signIn(page);
      await page.getByLabel("Code").fill(recoveryCodes[0] ?? "");
      await page.getByRole("button", { name: "Verify" }).click();
      const card = page.locator("section", { hasText: "Passkeys" });
      await card.getByLabel("Name").fill("E2E authenticator");
      await card.getByLabel("Password").fill(password);
      await card.getByRole("button", { name: "Add a passkey" }).click();
      await expect(card.getByText("E2E authenticator")).toBeVisible();

      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      await page
        .getByRole("button", { name: "Sign in with a passkey" })
        .click();
      await expect(page.getByText(email)).toBeVisible();
    });

    test("opens the security console for an admin with a second factor", async ({
      page,
    }) => {
      // Promoção pelo comando de operação, como em produção.
      execFileSync("node", ["../api/dist/cli/grant-admin.js", email], {
        env: { ...process.env },
        stdio: "pipe",
      });
      await signIn(page);
      await page.getByLabel("Code").fill(recoveryCodes[1] ?? "");
      await page.getByRole("button", { name: "Verify" }).click();
      await page.getByRole("button", { name: "Security console" }).click();
      await expect(
        page.getByRole("heading", { name: "Incidents" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Live sign-in feed" }),
      ).toBeVisible();
    });
  });
