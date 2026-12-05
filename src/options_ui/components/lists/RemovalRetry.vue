<script setup lang="ts">
// Named rather than left to the auto-import, as SiteExportChanges does.
import { describeRemovalReport, REMOVALS_RATE_LIMITED, REMOVALS_STOPPED } from '../../model/removalRetry.ts'

/**
 * Retry Failed Removals on the Marked for Later tile: while it runs, a job's
 * line — the bar, the count, the countdown of any pause, and Stop — and once
 * it ends, what it came to.
 */
const { removalReport, retryingRemovals, removalRetry, stoppingRemovals, stopRemovals } = useSiteExport()

const summary = computed(() => (removalReport.value ? describeRemovalReport(removalReport.value) : ''))
</script>

<template>
  <SiteExportProgress v-if="retryingRemovals" :view="removalRetry">
    <template #foot>
      <button type="button" class="outline-btn small-btn" data-action="stop-removals" :disabled="stoppingRemovals" @click="stopRemovals()">
        <span class="i-tabler-player-stop" aria-hidden="true" />
        Stop
      </button>
    </template>
  </SiteExportProgress>
  <div v-else-if="removalReport" flex="~ col gap-1">
    <p text="[12px] muted-fg" leading="[17px]" data-removal-summary m-0>
      {{ summary }}
    </p>
    <Callout v-if="removalReport.rateLimited" severity="warning">
      <p>{{ REMOVALS_RATE_LIMITED }}</p>
    </Callout>
    <Callout v-else-if="removalReport.stopped" severity="neutral">
      <p>{{ REMOVALS_STOPPED }}</p>
    </Callout>
    <WorkProblems :problems="removalReport.failed" />
  </div>
</template>
