<template>
  <div>
    <div class="card">
      <h2>题库管理</h2>
      <div class="row">
        <label>状态
          <select v-model="status" @change="load"><option value="">全部</option><option>draft</option><option>review</option><option>published</option><option>retired</option></select>
        </label>
        <button @click="seed">导入示例种子</button>
        <span class="meta">共 {{ total }} 题</span>
      </div>
      <div v-if="error" class="err">{{ error }}</div>
      <table>
        <thead><tr><th>ID</th><th>主题</th><th>题型</th><th>必考</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>
          <tr v-for="q in list" :key="q.id">
            <td>{{ q.id }}</td><td>{{ q.dimension }}</td><td>{{ q.type }}</td><td>{{ q.mustKnow ? '★' : '' }}</td><td>{{ q.status }}</td>
            <td>
              <button v-if="q.status === 'draft' || q.status === 'review'" @click="act(q.id, 'review')">送审</button>
              <button v-if="q.status === 'review' || q.status === 'draft'" @click="act(q.id, 'publish')">发布</button>
              <button v-if="q.status === 'published'" @click="act(q.id, 'retire')">退役</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api.js';
const list = ref<any[]>([]); const total = ref(0); const status = ref(''); const error = ref('');
async function load() {
  error.value = '';
  try { const q = status.value ? `?status=${status.value}` : ''; const r = await api.get<any>(`/api/questions${q}`); list.value = r.questions; total.value = r.total; } catch (e: any) { error.value = e.message; }
}
async function act(id: string, action: string) { try { await api.post(`/api/questions/${id}/${action}`, {}); await load(); } catch (e: any) { error.value = e.message; } }
async function seed() { try { await api.post('/api/questions/seed?bulk=1', {}); await load(); } catch (e: any) { error.value = e.message; } }
onMounted(load);
</script>
