import { expect, test } from '@playwright/test';

interface CheckResult {
    readonly name: string;
    readonly passed: boolean;
    readonly details: Readonly<Record<string, number | string | boolean>>;
}

interface VerificationReport {
    readonly passed: boolean;
    readonly results: readonly CheckResult[];
}

test('passes the complete browser regression suite', async ({ page }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto('/');
    await expect(page).toHaveTitle(/^(PASS|FAIL) - NextGrid Regression$/);

    const report = await page.locator('#results').evaluate((element): VerificationReport => {
        return JSON.parse(element.textContent ?? '') as VerificationReport;
    });
    const failedChecks = report.results.filter((result) => !result.passed);
    const failureDetails = failedChecks
        .map((result) => `${result.name}: ${JSON.stringify(result.details)}`)
        .join('\n');

    expect(pageErrors, `Uncaught page errors:\n${pageErrors.join('\n')}`).toEqual([]);
    await testInfo.attach('phase-2-browser-gate.json', {
        body: JSON.stringify(
            {
                browser: await page.evaluate(() => navigator.userAgent),
                viewport: page.viewportSize(),
                ...report,
            },
            null,
            2,
        ),
        contentType: 'application/json',
    });
    expect(report.results).toHaveLength(47);
    expect(failedChecks, failureDetails).toEqual([]);
    expect(report.passed).toBe(true);
});
