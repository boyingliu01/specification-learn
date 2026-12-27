<template>
  <div>
    <div class="card">
      <h2>统计</h2>
      <div class="row">
        <label>月份 <input v-model="month" placeholder="YYYY-MM" /></label>
        <button @click="load">刷新</button>
        <button class="secondary" @click="exportCsv">导出 CSV</button>
      </div>
      <div v-if="error" class="err">{{ error }}</div>
    </div>
    <div class="card" v-if="report">
      <div class="row">
        <div>答题 {{ report.attempts }}</div><div>正确率 {{ pct(report.correctRate) }}</div>
        <div>活跃用户 {{ report.activeUsers }}</div>
      </div>
      <h3>主题掌握度</h3>
      <div v-for="d in report.dimensions" :key="d.dimension" class="dim">
        <span>{{ d.dimension }}（{{ d.attempts }} 题，正确率 {{ pct(d.correctRate) }}）</span>
        <div class="bar"><i :style="{ width: pct(d.correctRate) }"></i></div>
      </div>
      <h3>遗忘曲线</h3>
      <div v-for="b in report.forgettingCurve?.buckets ?? []" :key="b.label">
        {{ b.label }}: {{ b.attempts }} 次，正确率 {{ pct(b.correctRate) }}
      </div>
      <h3>高危题</h3>
      <ul><li v-for="q in report.hardest" :key="q.questionId">{{ q.questionId }}（{{ q.attempts }} 次，错率 {{ pct(q.wrongRate) }}）</li></ul>
    </div>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api.js';
import { pct } from '../format.js';
const month = ref(''); const report = ref<any>(null); const error = ref('');
async function load() {
  error.value = '';
  try { report.value = await api.get<any>(`/api/stats/report${month.value ? `?month=${encodeURIComponent(month.value)}` : ''}`); } catch (e: any) { error.value = e.message; }
}
async function exportCsv() {
  error.value = '';
  try {
    const csv = await api.rawText(`/api/stats/report${month.value ? `?month=${encodeURIComponent(month.value)}&` : '?'}format=csv`);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `learn-report-${month.value || 'current'}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  } catch (e: any) { error.value = e.message; }
}
onMounted(load);
</script>
