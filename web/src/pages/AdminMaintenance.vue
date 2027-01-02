<template>
  <div>
    <div class="card">
      <h2>运维 / 数据清理</h2>
      <div v-if="error" class="err">{{ error }}</div>
      <table v-if="stats">
        <thead><tr><th>表</th><th>行数</th></tr></thead>
        <tbody><tr v-for="(n, t) in stats.tables" :key="t"><td>{{ t }}</td><td>{{ n }}</td></tr></tbody>
      </table>
      <div class="row">
        <label>保留天数 <input v-model.number="retention" type="number" min="7" max="3650" /></label>
        <label>审计保留天数 <input v-model.number="auditRetention" type="number" min="180" max="3650" /></label>
        <button class="secondary" @click="cleanup(true)">预览（dry run）</button>
        <button @click="cleanup(false)">执行清理</button>
      </div>
      <pre v-if="result">{{ JSON.stringify(result, null, 2) }}</pre>
    </div>
    <div class="card">
      <h2>调度</h2>
      <div class="row">
        <button v-for="t in tasks" :key="t" class="secondary" @click="runTask(t)">{{ t }}</button>
      </div>
      <pre v-if="schedResult">{{ JSON.stringify(schedResult, null, 2) }}</pre>
      <pre v-if="schedStatus">{{ JSON.stringify(schedStatus, null, 2) }}</pre>
    </div>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api.js';
const stats = ref<any>(null); const error = ref(''); const result = ref<any>(null);
const retention = ref(365); const auditRetention = ref(180);
const tasks = ['daily', 'due', 'recheck', 'weekly', 'cleanup', 'backup', 'all'];
const schedResult = ref<any>(null); const schedStatus = ref<any>(null);
async function runTask(task: string) {
  error.value = '';
  try {
    schedResult.value = await api.post('/api/scheduler/run', { task });
    schedStatus.value = await api.get('/api/scheduler/status');
  } catch (e: any) { error.value = e.message; }
}
async function load() {
  try {
    stats.value = await api.get('/api/admin/maintenance/stats');
    schedStatus.value = await api.get('/api/scheduler/status');
  } catch (e: any) { error.value = e.message; }
}
async function cleanup(dryRun: boolean) {
  error.value = '';
  try {
    result.value = await api.post('/api/admin/maintenance/cleanup', { retention_days: retention.value, audit_retention_days: auditRetention.value, dry_run: dryRun });
    await load();
  } catch (e: any) { error.value = e.message; }
}
onMounted(load);
</script>
