import { LAYOUT, PANEL_IDS } from "../../config/constants";
import { IStorageObject } from "./IStorageObject";

const VALID_PANEL_IDS = [PANEL_IDS.MAP, PANEL_IDS.LAYERS, PANEL_IDS.DECORATION_LIST];
// Panels that must appear in every valid layout
const REQUIRED_PANEL_IDS = [PANEL_IDS.MAP, PANEL_IDS.LAYERS, PANEL_IDS.DECORATION_LIST];

export type PanelNode = { type: 'panel'; panelId: string };
export type SplitNode = { type: 'split'; direction: 'horizontal' | 'vertical'; ratio: number; first: DockLayoutNode; second: DockLayoutNode };
export type DockLayoutNode = PanelNode | SplitNode;

export class UILayout implements IStorageObject {
    tree: DockLayoutNode;
    version: number;

    static readonly STORAGE_KEY: string = 'gw2-decotron-layout';
    static readonly DEFAULT_VALUE: Readonly<Partial<UILayout>> = Object.freeze({
        tree: this.createSplitNode('vertical', 0.8125,
            this.createPanelNode(PANEL_IDS.MAP),
            this.createSplitNode('horizontal', 0.35,
                this.createPanelNode(PANEL_IDS.LAYERS),
                this.createPanelNode(PANEL_IDS.DECORATION_LIST)
            )
        ),
        version: 1
    } as Partial<UILayout>);

    constructor(input?: Partial<UILayout>) {
        this.tree = input?.tree ? input.tree : UILayout.DEFAULT_VALUE.tree!;
        this.version = input?.version ? input.version : UILayout.DEFAULT_VALUE.version!;
    }

    get STORAGE_KEY(): string {
        return UILayout.STORAGE_KEY;
    }

    get DEFAULT_VALUE(): Readonly<Partial<UILayout>> {
        return UILayout.DEFAULT_VALUE;
    }

    /**
     * Validate the layout configuration.
     * @returns {{ valid: boolean, errors: string[] }}
     */
    validate(): { valid: boolean; errors: string[] } {
        const errors: string[] = [];

        // Check depth first (fail-fast on pathological trees)
        const depth = this._maxDepth(this.tree);
        if (depth > LAYOUT.MAX_TREE_DEPTH) {
            errors.push(`Tree depth ${depth} exceeds maximum allowed depth of ${LAYOUT.MAX_TREE_DEPTH}`);
            return { valid: false, errors };
        }

        // Validate structural rules recursively
        this._validateTree(this.tree, errors);

        // Validate panel completeness and uniqueness
        const panelIds = this._collectPanelIds(this.tree);
        const duplicates = panelIds.filter((id, idx) => panelIds.indexOf(id) !== idx);
        if (duplicates.length > 0) {
            errors.push(`Duplicate panel IDs found: ${[...new Set(duplicates)].join(', ')}`);
        }
        REQUIRED_PANEL_IDS.forEach(id => {
            if (!panelIds.includes(id)) {
                errors.push(`Missing required panel: "${id}"`);
            }
        });

        return { valid: errors.length === 0, errors };
    }

    /**
     * Create a PanelNode leaf.
     * @param {string} panelId
     * @returns {{ type: 'panel', panelId: string }}
     */
    static createPanelNode(panelId: string): PanelNode {
        return { type: 'panel', panelId };
    }

    /**
     * Create a SplitNode branch.
     * @param {'horizontal'|'vertical'} direction
     * @param {number} ratio  Fraction of space for `first` child (0.0–1.0)
     * @param {object} first
     * @param {object} second
     * @returns {{ type: 'split', direction: string, ratio: number, first: object, second: object }}
     */
    static createSplitNode(direction: 'horizontal' | 'vertical', ratio: number, first: DockLayoutNode, second: DockLayoutNode): SplitNode {
        return { type: 'split', direction, ratio, first, second };
    }

    /**
     * Find the first node in the tree matching `predicate`.
     * @param {object} tree
     * @param {Function} predicate
     * @param {string[]} [path=[]]
     * @returns {{ node: object, path: string[] } | null}
     */
    static findNode(tree: DockLayoutNode | null, predicate: (node: DockLayoutNode) => boolean, path: string[] = []): { node: DockLayoutNode; path: string[] } | null {
        if (!tree) return null;
        if (predicate(tree)) return { node: tree, path: [...path] };

        if (tree.type === 'split') {
            const inFirst = this.findNode(tree.first, predicate, [...path, 'first']);
            if (inFirst) return inFirst;
            const inSecond = this.findNode(tree.second, predicate, [...path, 'second']);
            if (inSecond) return inSecond;
        }

        return null;
    }

    /**
     * Replace the first node matching `predicate` with `replacement` (immutable).
     * @param {object} tree
     * @param {Function} predicate
     * @param {object} replacement
     * @returns {object} New tree with the replaced node
     */
    static replaceNode(tree: DockLayoutNode | null, predicate: (node: DockLayoutNode) => boolean, replacement: DockLayoutNode): DockLayoutNode | null {
        if (!tree) return tree;
        if (predicate(tree)) return replacement;

        if (tree.type === 'split') {
            const newFirst = this.replaceNode(tree.first, predicate, replacement);
            const newSecond = this.replaceNode(tree.second, predicate, replacement);
            if (newFirst !== tree.first || newSecond !== tree.second) {
                return this.createSplitNode(tree.direction, tree.ratio, newFirst ?? tree.first, newSecond ?? tree.second);
            }
        }

        return tree;
    }

    private _collectPanelIds(node: DockLayoutNode | null, result: string[] = []): string[] {
        if (!node) return result;
        if (node.type === 'panel') { result.push(node.panelId); return result; }
        if (node.type === 'split') {
            this._collectPanelIds(node.first, result);
            this._collectPanelIds(node.second, result);
        }
        return result;
    }

    private _maxDepth(node: DockLayoutNode | null, depth: number = 1): number {
        if (!node || node.type !== 'split') return depth;
        return Math.max(
            this._maxDepth(node.first, depth + 1),
            this._maxDepth(node.second, depth + 1)
        );
    }

    private _validateTree(node: DockLayoutNode | null, errors: string[], depth: number = 1): void {
        if (!node) {
            errors.push('Tree node is null or undefined');
            return;
        }

        if (depth > LAYOUT.MAX_TREE_DEPTH) {
            // Depth already reported by the outer check; stop recursing
            return;
        }

        if (node.type === 'panel') {
            if (!VALID_PANEL_IDS.includes(node.panelId)) {
                errors.push(`Invalid panelId: "${node.panelId}"`);
            }

        } else if (node.type === 'split') {
            if (typeof node.ratio !== 'number' ||
                node.ratio < LAYOUT.SPLIT_RATIO_MIN ||
                node.ratio > LAYOUT.SPLIT_RATIO_MAX) {
                errors.push(
                    `SplitNode ratio ${node.ratio} is outside allowed bounds ` +
                    `[${LAYOUT.SPLIT_RATIO_MIN}, ${LAYOUT.SPLIT_RATIO_MAX}]`
                );
            }
            if (node.direction !== 'horizontal' && node.direction !== 'vertical') {
                errors.push(`SplitNode direction must be 'horizontal' or 'vertical', got: "${node.direction}"`);
            }
            this._validateTree(node.first, errors, depth + 1);
            this._validateTree(node.second, errors, depth + 1);

        } else {
            errors.push(`Unknown node type: "${(node as { type: string }).type}"`);
        }
    }
}