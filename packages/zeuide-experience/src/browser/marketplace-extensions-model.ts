import { injectable } from '@theia/core/shared/inversify';
import { CancellationToken } from '@theia/core/lib/common/cancellation';
import { VSXExtensionsModel } from '@theia/vsx-registry/lib/browser/vsx-extensions-model';
import { ParsedQuery, VSXExtensionsSearchModel, VSXSearchMode } from '@theia/vsx-registry/lib/browser/vsx-extensions-search-model';

const EXTENSIONS_TOKEN = '@extensions';

@injectable()
export class MarketplaceSearchModel extends VSXExtensionsSearchModel {
    override parseQuery(): ParsedQuery {
        const query = super.parseQuery();
        if (query.mode === VSXSearchMode.None && (!query.typeTokens.size || query.typeTokens.has(EXTENSIONS_TOKEN))) {
            return { ...query, mode: VSXSearchMode.Search };
        }
        return query;
    }
}

@injectable()
export class MarketplaceExtensionsModel extends VSXExtensionsModel {
    protected catalogVisible = false;

    setCatalogVisible(visible: boolean): void {
        this.catalogVisible = visible;
        if (visible && this.isPopularQuery()) {
            this.updateSearchResult();
        }
    }

    protected isPopularQuery(): boolean {
        const { mode, freeText } = this.search.parseQuery();
        return mode === VSXSearchMode.Search && !freeText && this.search.isTokenEnabled(EXTENSIONS_TOKEN);
    }

    protected override async doUpdateSearchResult(
        options: Parameters<VSXExtensionsModel['doUpdateSearchResult']>[0],
        token: CancellationToken
    ): Promise<void> {
        this._searchError = undefined;
        if (!this.catalogVisible || !this.isPopularQuery()) {
            return super.doUpdateSearchResult(options, token);
        }

        await this.doChange(async () => {
            try {
                const [filter, result] = await Promise.all([
                    this.vsxApiFilter(),
                    this.vsxRegistryService.search({ includeAllVersions: true, sortBy: 'downloadCount', sortOrder: 'desc', size: 40 }),
                ]);
                if (token.isCancellationRequested || !this.isPopularQuery()) {
                    return;
                }

                const entries = result.extensions.flatMap(data => {
                    const id = `${data.namespace}.${data.name}`.toLowerCase();
                    const version = filter.getLatestCompatibleVersion(data);
                    return version && !this.isBuiltIn(id) ? [{ data, id, version }] : [];
                });
                const verifiedOnly = this.preferences.get('extensions.onlyShowVerifiedExtensions');
                const verification = entries.map(({ id, version }) => this.fetchVerifiedStatus(id, version));
                const verified = verifiedOnly ? await Promise.all(verification) : [];
                if (token.isCancellationRequested || !this.isPopularQuery()) {
                    return;
                }

                this._searchResult = new Set();
                entries.forEach(({ data, id, version }, index) => {
                    this.addExtensions(data, id, version, verified[index]);
                    if (!verifiedOnly) {
                        void verification[index].then(status => {
                            if (!token.isCancellationRequested && this.isPopularQuery()) {
                                void this.doChange(async () => this.getExtension(id)?.update({ verified: status }), token);
                            }
                        });
                    }
                });
            } catch (error) {
                if (!token.isCancellationRequested && this.isPopularQuery()) {
                    this._searchError = error instanceof Error ? error.message : String(error);
                }
            }
        }, token);
    }
}
