export interface DatasourceRevisionSource {
    getPendingDatasourceRevision(): number | null;
    getDatasourceRevision(): number;
    getDatasourceOwner(): object;
    getDatasourceGeneration(): number;
    flushPendingDatasourceChanges(): void;
    acknowledgeDatasourceRevision(revision: number, owner: object, generation: number): boolean;
}

export interface DatasourceFrameToken {
    readonly source: DatasourceRevisionSource;
    readonly owner: object;
    readonly generation: number;
    readonly revision: number;
}

/** Tracks metadata acknowledgement, not row data, events, DOM or scheduling. */
export class DatasourceFrameCoordinator {
    private source: DatasourceRevisionSource | null = null;
    private prepared: Readonly<DatasourceFrameToken> | null = null;
    private accepted: Readonly<DatasourceFrameToken> | null = null;
    private failed: Readonly<{
        token: Readonly<DatasourceFrameToken>;
        invalidationKey: string;
    }> | null = null;
    private blocked = false;
    private destroyed = false;

    prepare(
        source: DatasourceRevisionSource,
        getInvalidationKey: () => string = (): string => '',
    ): Readonly<DatasourceFrameToken> | null {
        if (this.destroyed) throw new Error('Cannot use a destroyed datasource frame coordinator');
        if (source !== this.source) {
            this.reset();
            this.source = source;
        }
        const pending = source.getPendingDatasourceRevision();
        if (pending === null) {
            this.prepared = null;
            this.blocked = false;
            return null;
        }
        let token = this.capture(source, pending);
        if (
            this.failed &&
            this.sameRevision(this.failed.token, token) &&
            this.failed.invalidationKey === getInvalidationKey()
        ) {
            this.blocked = true;
            return null;
        }
        this.prepared = token;
        try {
            source.flushPendingDatasourceChanges();
        } catch (error) {
            this.rejectPreparation(token, getInvalidationKey());
            throw error;
        }
        token = this.capture(source, source.getDatasourceRevision());
        if (
            this.accepted &&
            this.sameSource(this.accepted, token) &&
            token.revision <= this.accepted.revision
        ) {
            this.prepared = null;
            this.blocked = false;
            return null;
        }
        this.prepared = token;
        this.failed = null;
        this.blocked = false;
        return token;
    }

    assertCurrent(token: Readonly<DatasourceFrameToken>): void {
        if (
            this.destroyed ||
            this.prepared !== token ||
            this.source !== token.source ||
            token.owner !== token.source.getDatasourceOwner() ||
            token.generation !== token.source.getDatasourceGeneration() ||
            token.revision !== token.source.getDatasourceRevision()
        ) {
            throw new Error('Stale datasource frame');
        }
    }

    accept<R>(token: Readonly<DatasourceFrameToken>, commit: () => R): R {
        this.assertCurrent(token);
        const result = commit();
        this.accepted = token;
        this.prepared = null;
        this.failed = null;
        this.blocked = false;
        return result;
    }

    acknowledgeAccepted(token: Readonly<DatasourceFrameToken>): boolean {
        return (
            !this.destroyed &&
            this.accepted === token &&
            token.source.acknowledgeDatasourceRevision(
                token.revision,
                token.owner,
                token.generation,
            )
        );
    }

    rejectPreparation(token: Readonly<DatasourceFrameToken>, invalidationKey: string): void {
        if (this.destroyed || this.prepared !== token) return;
        this.failed = Object.freeze({ token, invalidationKey });
        this.prepared = null;
        this.blocked = true;
    }

    discardPreparation(token: Readonly<DatasourceFrameToken>): void {
        if (this.prepared !== token) return;
        this.prepared = null;
        this.blocked = false;
    }

    isBlocked(): boolean {
        return this.blocked;
    }

    reset(): void {
        this.source = null;
        this.prepared = null;
        this.accepted = null;
        this.failed = null;
        this.blocked = false;
    }

    destroy(): void {
        this.reset();
        this.destroyed = true;
    }

    private capture(
        source: DatasourceRevisionSource,
        revision: number,
    ): Readonly<DatasourceFrameToken> {
        return Object.freeze({
            source,
            revision,
            owner: source.getDatasourceOwner(),
            generation: source.getDatasourceGeneration(),
        });
    }

    private sameSource(
        left: Readonly<DatasourceFrameToken>,
        right: Readonly<DatasourceFrameToken>,
    ): boolean {
        return (
            left.source === right.source &&
            left.owner === right.owner &&
            left.generation === right.generation
        );
    }

    private sameRevision(
        left: Readonly<DatasourceFrameToken>,
        right: Readonly<DatasourceFrameToken>,
    ): boolean {
        return this.sameSource(left, right) && left.revision === right.revision;
    }
}
