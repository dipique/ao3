<script setup lang="ts">
/**
 * The works a run left for the reader to look at, behind their count: each
 * linked to its page on AO3, with why.
 */
defineProps<{
  problems: { workId: string, reason: string }[]
}>()

const open = ref(false)
</script>

<template>
  <div v-if="problems.length" flex="~ col gap-1" data-work-problems>
    <Button variant="link" self-start p-0 :aria-expanded="open" @click.prevent="open = !open">
      {{ problems.length.toLocaleString() }} {{ problems.length === 1 ? 'work needs' : 'works need' }} a look
      <Icon :class="open ? 'i-mdi-chevron-up' : 'i-mdi-chevron-down'" ml-1 />
    </Button>
    <ul v-if="open" flex="~ col gap-1" max-h-64 overflow-y-auto text="[12px]" leading="[16px]">
      <li v-for="problem in problems" :key="`${problem.workId}-${problem.reason}`" flex="~ col">
        <ArchiveLink :path="`/works/${problem.workId}`">
          Work {{ problem.workId }}
        </ArchiveLink>
        <span text="[11.5px] muted-fg" leading="[16px]">{{ problem.reason }}</span>
      </li>
    </ul>
  </div>
</template>
