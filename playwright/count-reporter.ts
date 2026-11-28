// Records how many tests a run selected, so the batch runner can tell an empty batch from an
// empty selection. Added by scripts/test-browser.mjs through `--add-reporter`.
import { writeFileSync } from 'node:fs';
import type { FullConfig, Reporter, Suite } from '@playwright/test/reporter';

export default class CountReporter implements Reporter {
    onBegin(_config: FullConfig, suite: Suite): void {
        const file = process.env.NEXTGRID_RUN_COUNT_FILE;
        if (file) writeFileSync(file, String(suite.allTests().length));
    }

    printsToStdio(): boolean {
        return false;
    }
}
