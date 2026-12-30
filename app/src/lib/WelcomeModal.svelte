<script lang="ts">
	import { onMount } from 'svelte';
	import { getVersion } from '@tauri-apps/api/app';
	import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
	import Button from './Button.svelte';
	import { appWindow } from './window.svelte';

	const STORAGE_KEY = 'lastSeenVersion';
	const REPO = 'rubcc95/server-monitor';

	type InlineToken = { kind: 'text' | 'bold' | 'code'; value: string };
	type Block =
		| { kind: 'heading'; text: string }
		| { kind: 'list'; items: InlineToken[][] }
		| { kind: 'paragraph'; tokens: InlineToken[] };

	let version = $state<string | null>(null);
	let blocks = $state<Block[]>([]);
	let open = $state(false);

	/** Tokeniza negritas (**texto**) y codigo en linea (`texto`) sin usar `{@html}`. */
	function parseInline(input: string): InlineToken[] {
		const tokens: InlineToken[] = [];
		const regex = /\*\*([^*]+)\*\*|`([^`]+)`/g;
		let last = 0;
		for (const match of input.matchAll(regex)) {
			const idx = match.index ?? 0;
			if (idx > last) {
				tokens.push({ kind: 'text', value: input.slice(last, idx) });
			}
			if (match[1] !== undefined) {
				tokens.push({ kind: 'bold', value: match[1] });
			} else if (match[2] !== undefined) {
				tokens.push({ kind: 'code', value: match[2] });
			}
			last = idx + match[0].length;
		}
		if (last < input.length) {
			tokens.push({ kind: 'text', value: input.slice(last) });
		}
		return tokens;
	}

	/** Extrae solo la seccion `## <version>` del CHANGELOG. */
	function extractSection(markdown: string, targetVersion: string): string | null {
		const normalized = targetVersion.trim().replace(/^v/, '');
		const lines = markdown.split(/\r?\n/);
		let collecting = false;
		const collected: string[] = [];

		for (const line of lines) {
			const heading = line.match(/^##\s+v?([0-9][^\s]*)/);
			if (heading) {
				if (collecting) break;
				if (heading[1] === normalized) {
					collecting = true;
				}
				continue;
			}
			if (collecting) collected.push(line);
		}

		const content = collected.join('\n').trim();
		return content || null;
	}

	/** Convierte la seccion Markdown en bloques estilizados. */
	function parseBlocks(section: string): Block[] {
		const result: Block[] = [];
		let listItems: InlineToken[][] = [];

		const flushList = (): void => {
			if (listItems.length > 0) {
				result.push({ kind: 'list', items: listItems });
				listItems = [];
			}
		};

		for (const raw of section.split(/\r?\n/)) {
			const line = raw.trim();
			if (!line) {
				flushList();
				continue;
			}
			const subHeading = line.match(/^###\s+(.+)$/);
			if (subHeading) {
				flushList();
				result.push({ kind: 'heading', text: subHeading[1].trim() });
				continue;
			}
			const bullet = line.match(/^[-*]\s+(.+)$/);
			if (bullet) {
				listItems.push(parseInline(bullet[1].trim()));
				continue;
			}
			flushList();
			result.push({ kind: 'paragraph', tokens: parseInline(line) });
		}

		flushList();
		return result;
	}

	async function fetchChangelog(targetVersion: string): Promise<string | null> {
		const normalized = targetVersion.trim().replace(/^v/, '');
		const urls = [
			`https://raw.githubusercontent.com/${REPO}/v${normalized}/CHANGELOG.md`,
			`https://raw.githubusercontent.com/${REPO}/main/CHANGELOG.md`
		];

		for (const url of urls) {
			try {
				const response = await tauriFetch(url);
				if (response.ok) return await response.text();
			} catch {
				// Intentar el siguiente origen.
			}
		}
		return null;
	}

	function dismiss(): void {
		if (version) {
			try {
				localStorage.setItem(STORAGE_KEY, version);
			} catch {
				// Ignorar si localStorage no esta disponible.
			}
		}
		open = false;
	}

	onMount(async () => {
		if (!appWindow.desktop) return;

		let current: string;
		try {
			current = (await getVersion()).trim().replace(/^v/, '');
		} catch {
			return;
		}

		let seen: string | null = null;
		try {
			seen = localStorage.getItem(STORAGE_KEY)?.trim().replace(/^v/, '') ?? null;
		} catch {
			// Sin persistencia local.
		}
		if (seen === current) return;

		const markdown = await fetchChangelog(current);
		if (!markdown) return;

		const section = extractSection(markdown, current);
		if (!section) return;

		const parsed = parseBlocks(section);
		if (parsed.length === 0) return;

		version = current;
		blocks = parsed;
		open = true;
	});
</script>

{#if open && version}
	<div class="backdrop" role="presentation">
		<div class="modal" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
			<header class="modal-head">
				<span class="badge">v{version}</span>
				<h2 id="welcome-title">Novedades de la actualización</h2>
			</header>

			<div class="modal-body">
				{#each blocks as block, i (i)}
					{#if block.kind === 'heading'}
						<h3>{block.text}</h3>
					{:else if block.kind === 'list'}
						<ul>
							{#each block.items as item, j (j)}
								<li>
									{#each item as token, k (k)}
										{#if token.kind === 'bold'}
											<strong>{token.value}</strong>
										{:else if token.kind === 'code'}
											<code>{token.value}</code>
										{:else}
											{token.value}
										{/if}
									{/each}
								</li>
							{/each}
						</ul>
					{:else}
						<p>
							{#each block.tokens as token, k (k)}
								{#if token.kind === 'bold'}
									<strong>{token.value}</strong>
								{:else if token.kind === 'code'}
									<code>{token.value}</code>
								{:else}
									{token.value}
								{/if}
							{/each}
						</p>
					{/if}
				{/each}
			</div>

			<footer class="modal-foot">
				<Button variant="primary" onclick={dismiss}>Entendido</Button>
			</footer>
		</div>
	</div>
{/if}

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		z-index: 100;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 1.5rem;
		background: rgb(2 6 23 / 72%);
		backdrop-filter: blur(4px);
	}
	.modal {
		display: flex;
		flex-direction: column;
		width: min(36rem, 100%);
		max-height: min(38rem, calc(100vh - 3rem));
		overflow: hidden;
		color: #e2e8f0;
		background: #111c33;
		border: 1px solid #334155;
		border-radius: 12px;
		box-shadow: 0 24px 60px rgb(0 0 0 / 55%);
	}
	.modal-head {
		display: flex;
		align-items: center;
		gap: 0.65rem;
		padding: 1.1rem 1.35rem;
		background: #0f172a;
		border-bottom: 1px solid #1e293b;
	}
	.badge {
		flex: 0 0 auto;
		padding: 0.12rem 0.5rem;
		color: #bae6fd;
		font-size: 0.75rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		background: rgb(56 189 248 / 14%);
		border: 1px solid rgb(56 189 248 / 35%);
		border-radius: 999px;
	}
	h2 {
		margin: 0;
		font-size: 1.05rem;
		font-weight: 700;
		color: #f8fafc;
	}
	.modal-body {
		flex: 1 1 auto;
		overflow-y: auto;
		padding: 1.1rem 1.35rem;
		font-size: 0.9rem;
		line-height: 1.55;
		color: #cbd5e1;
	}
	h3 {
		margin: 1rem 0 0.45rem;
		font-size: 0.78rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #38bdf8;
	}
	.modal-body > h3:first-child {
		margin-top: 0;
	}
	ul {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		margin: 0;
		padding-left: 1.15rem;
	}
	li::marker {
		color: #38bdf8;
	}
	p {
		margin: 0.5rem 0;
	}
	strong {
		color: #f1f5f9;
		font-weight: 600;
	}
	code {
		padding: 0.08rem 0.35rem;
		color: #bae6fd;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.82em;
		background: #0f172a;
		border: 1px solid #1e293b;
		border-radius: 4px;
	}
	.modal-foot {
		display: flex;
		justify-content: flex-end;
		padding: 0.9rem 1.35rem;
		background: #0f172a;
		border-top: 1px solid #1e293b;
	}
</style>
