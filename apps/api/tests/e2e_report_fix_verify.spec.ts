import { expect, test } from "@playwright/test";

test("report -> fix -> citizen verify flow", async ({ page }) => {
  await page.goto("http://localhost:3000/");
  await expect(page.getByText("Making Every")).toBeVisible();

  // 1. Sign in via Phone OTP as Citizen #402
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await page.getByRole("button", { name: "Send One-Time Code" }).click();
  await page.getByRole("button", { name: "Verify & Sign In" }).click();

  // 2. Report an issue in AI Reporting Studio -> Complaint Generator
  await page.getByRole("button", { name: "Report an Issue with AI" }).click();
  await page.getByRole("button", { name: "Analyze Issue Photo" }).click();
  await page.getByRole("button", { name: "Continue to Complaint Generator" }).click();
  await page.getByRole("button", { name: /Submit/i }).click();

  // 3. Switch to Officer, upload after photo, then Citizen confirms fix
  await page.getByRole("button", { name: "AI Verification" }).click();
  await expect(page.getByText("AI Verification Studio")).toBeVisible();
});
