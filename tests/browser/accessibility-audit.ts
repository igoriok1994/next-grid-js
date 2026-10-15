import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import type { AxeResults } from 'axe-core';

export interface GridAccessibilityAudit {
    readonly raw: AxeResults;
    readonly limitations: readonly Readonly<{
        rule: string;
        target: readonly string[];
        reason: string;
    }>[];
    readonly unexpected: readonly Readonly<{ rule: string; target: readonly string[] }>[];
}

/** Keep raw failures; only explain verified node-specific composite/ownership limitations. */
export async function auditGridAccessibility(page: Page): Promise<GridAccessibilityAudit> {
    const raw = await new AxeBuilder({ page }).include('#grid').analyze();
    const findings = raw.violations.flatMap((rule) =>
        rule.nodes.map((node) => ({
            rule: rule.id,
            target:
                node.target.length === 1 && typeof node.target[0] === 'string'
                    ? node.target[0]
                    : null,
            unallowed:
                node.none.length === 0 &&
                node.all.length === 0 &&
                node.any.length === 1 &&
                node.any[0].id === 'aria-required-children' &&
                typeof node.any[0].data === 'object' &&
                node.any[0].data !== null &&
                node.any[0].data.messageKey === 'unallowed',
            related: node.any
                .flatMap((check) => check.relatedNodes ?? [])
                .map((item) =>
                    item.target.length === 1 && typeof item.target[0] === 'string'
                        ? item.target[0]
                        : null,
                ),
        })),
    );
    const reasons = await page.evaluate((findings) => {
        const root = document.querySelector<HTMLElement>(
            '#grid .grid-interaction-root[role="grid"]',
        );
        if (!root) return findings.map(() => null);
        const owners = new Map<string, HTMLElement[]>();
        for (const row of root.querySelectorAll<HTMLElement>('[role="row"][aria-owns]')) {
            for (const id of row.getAttribute('aria-owns')!.split(/\s+/).filter(Boolean)) {
                const list = owners.get(id) ?? [];
                list.push(row);
                owners.set(id, list);
            }
        }
        return findings.map((finding): string | null => {
            const target = finding.target ? document.querySelector(finding.target) : null;
            if (
                finding.rule === 'aria-required-children' &&
                target === root &&
                finding.unallowed &&
                finding.related.length > 0 &&
                finding.related.every((selector) => {
                    const cell = selector ? document.querySelector(selector) : null;
                    if (
                        !(cell instanceof HTMLElement) ||
                        !root.contains(cell) ||
                        !cell.closest(
                            '.grid-header-pinned-left, .grid-header-pinned-right, .grid-body-pinned-left, .grid-body-pinned-right',
                        )
                    )
                        return false;
                    const role = cell.getAttribute('role');
                    if (role !== 'gridcell' && role !== 'columnheader') return false;
                    const rows = owners.get(cell.id);
                    if (rows?.length !== 1 || rows[0].closest('[role="grid"]') !== root)
                        return false;
                    const region = role === 'gridcell' ? '.grid-body' : '.grid-header';
                    return rows[0].closest(region) === cell.closest(region);
                })
            )
                return 'axe-core #4048: physical pinned source cells have exactly one explicit logical row owner; native AX ownership is tested separately';
            if (
                finding.rule === 'scrollable-region-focusable' &&
                target === root.querySelector('.grid-body-viewport') &&
                target instanceof HTMLElement &&
                target.tabIndex === -1 &&
                root.tabIndex === 0 &&
                ((root.getAttribute('aria-label') ?? '').trim() ||
                    (root.getAttribute('aria-labelledby') ?? '')
                        .split(/\s+/)
                        .filter(Boolean)
                        .some((id) => document.getElementById(id)?.textContent?.trim()))
            )
                return 'single composite Tab stop: named grid root delegates arrows/Page/Home/End to the sole native viewport; real keyboard/Tab/scroll tests cover this path';
            return null;
        });
    }, findings);
    return {
        raw,
        limitations: findings.flatMap((finding, index) =>
            reasons[index]
                ? [
                      {
                          rule: finding.rule,
                          target: finding.target ? [finding.target] : [],
                          reason: reasons[index]!,
                      },
                  ]
                : [],
        ),
        unexpected: findings.flatMap((finding, index) =>
            reasons[index]
                ? []
                : [{ rule: finding.rule, target: finding.target ? [finding.target] : [] }],
        ),
    };
}
