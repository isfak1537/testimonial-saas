import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

test.describe("Connect an agent (API tokens)", () => {
  test("create a token → shown once → revoke it", async ({ page }) => {
    await signUp(page);
    await page.getByRole("link", { name: "Connect an agent" }).click();
    await expect(page).toHaveURL(/\/app\/settings\/agents$/);
    await expect(page.getByText("No tokens yet.")).toBeVisible();

    await page.getByLabel("Name", { exact: true }).fill("Claude");
    await page.getByRole("button", { name: "Create token" }).click();

    const secret = page.getByLabel("New token", { exact: true });
    await expect(secret).toBeVisible();
    const token = await secret.inputValue();
    expect(token).toMatch(/^tsk_[A-Za-z0-9_-]{43}$/);
    await expect(page.getByRole("cell", { name: `…${token.slice(-4)}` })).toBeVisible();
    await expect(page.getByRole("cell", { name: "active" })).toBeVisible();

    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);

    // After a reload the secret is gone for good; only the last four characters remain.
    await page.reload();
    await expect(page.getByLabel("New token", { exact: true })).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(token);

    await page.getByRole("button", { name: "Revoke Claude" }).click();
    await page.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(page.getByRole("cell", { name: "revoked" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Revoke Claude" })).toHaveCount(0);
  });

  test("shows a field error for a missing name", async ({ page }) => {
    await signUp(page);
    await page.goto("/app/settings/agents");
    await page.getByRole("button", { name: "Create token" }).click();
    await expect(page.getByLabel("Name", { exact: true })).toHaveAttribute("aria-invalid", "true");
  });
});
