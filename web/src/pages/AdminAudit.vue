<template>
  <div class="card">
    <h2>审计</h2>
    <div class="row">
      <label>action <input v-model="action" /></label>
      <label>actor <input v-model="actor" /></label>
      <button @click="load">查询</button>
    </div>
    <div v-if="error" class="err">{{ error }}</div>
    <table>
      <thead><tr><th>时间</th><th>actor</th><th>action</th><th>target</th></tr></thead>
      <tbody>
        <tr v-for="e in entries" :key="e.id"><td>{{ e.createdAt }}</td><td>{{ e.actor }}</td><td>{{ e.action }}</td><td>{{ e.target }}</td></tr>
      </tbody>
    </table>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api.js';
const entries = ref<any[]>([]); const action = ref(''); const actor = ref(''); const error = ref('');
async function load() {
  error.value = '';
  const p: string[] = [];
  if (action.value) p.push(`action=${encodeURIComponent(action.value)}`);
  if (actor.value) p.push(`actor=${encodeURIComponent(actor.value)}`);
  try { entries.value = (await api.get<any>(`/api/admin/audit${p.length ? '?' + p.join('&') : ''}`)).entries; } catch (e: any) { error.value = e.message; }
}
onMounted(load);
</script>
