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
      <div v-for="b in report.forgettingCurve?.buckets ?? []" :key="b.label" class="dim">
        <span>{{ b.label }}: {{ b.attempts }} 次，正确率 {{ pct(b.correctRate) }}</span>
        <div class="bar"><i :style="{ width: pct(b.correctRate) }"></i></div>
      </div>
      <h3>难度分布</h3>
      <div v-for="l in difficulty" :key="l.difficulty" class="dim">
        <span>难度 {{ l.difficulty }}：{{ l.questions }} 题（{{ pct(l.percent) }}）</span>
        <div class="bar"><i :style="{ width: pct(l.percent) }"></i></div>
      </div>
      <h3>薄弱点</h3>
      <div v-if="weaknesses">
        <div v-for="d in weaknesses.dimensions" :key="d.dimension" class="dim">
          <span>{{ d.dimension }} 错率 {{ pct(d.wrongRate) }}（{{ d.attempts }} 次 / {{ d.users }} 人）</span>
          <div class="bar"><i :style="{ width: pct(d.wrongRate), background: '#dc2626' }"></i></div>
        </div>
        <p class="meta">待补强必考题：{{ weaknesses.forgottenMustKnow?.notPassed ?? 0 }} 人次，未覆盖 {{ weaknesses.forgottenMustKnow?.uncovered ?? 0 }} 人次</p>
        <ul><li v-for="q in weaknesses.questions.slice(0, 10)" :key="q.questionId">{{ q.questionId }} — 错率 {{ pct(q.wrongRate) }}（{{ q.attempts }} 次）</li></ul>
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
const month = ref(''); const report = ref<any>(null); const weaknesses = ref<any>(null); const difficulty = ref<any[]>([]); const error = ref('');
async function load() {
  error.value = '';
  try {
    report.value = await api.get<any>(`/api/stats/report${month.value ? `?month=${encodeURIComponent(month.value)}` : ''}`);
    weaknesses.value = await api.get<any>('/api/stats/weaknesses');
    difficulty.value = (await api.get<any>('/api/stats/difficulty')).levels;
  } catch (e: any) { error.value = e.message; }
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
