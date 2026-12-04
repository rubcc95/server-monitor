<script lang="ts">
	import Field from '../../lib/Field.svelte';

	let {
		name,
		warn = $bindable(),
		crit = $bindable(),
		max = 100,
		step = 1
	}: {
		name: string;
		warn: number;
		crit: number;
		max?: number;
		step?: number;
	} = $props();
</script>

<div class="threshold-row">
	<span class="threshold-name">{name}</span>
	<Field label="Aviso">
		<input type="number" min="0" {max} {step} bind:value={warn} required />
	</Field>
	<Field label="Crítico">
		<input type="number" min="0" {max} {step} bind:value={crit} required />
	</Field>
</div>

<style>
	.threshold-row {
		display: grid;
		grid-template-columns: 7rem minmax(0, 1fr) minmax(0, 1fr);
		gap: 0.6rem;
		align-items: end;
	}
	.threshold-name {
		padding-bottom: 0.55rem;
		color: #cbd5e1;
		font-size: 0.85rem;
		font-weight: 600;
	}
	@media (max-width: 640px) {
		.threshold-row {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			gap: 0.5rem;
		}
		.threshold-name {
			grid-column: 1 / -1;
			padding-bottom: 0;
		}
	}
</style>
