<template>
  <div>
    <div class="card">
      <h2>题库管理</h2>
      <div class="row">
        <label>状态
          <select v-model="status" @change="load"><option value="">全部</option><option>draft</option><option>review</option><option>published</option><option>retired</option></select>
        </label>
        <label>搜索 <input v-model="keyword" placeholder="题干/解析/来源/标签" @keyup.enter="load" /></label>
        <label>题型
          <select v-model="type" @change="load"><option value="">全部</option><option>single</option><option>multi</option><option>truefalse</option><option>scenario</option><option>ordering</option><option>feynman</option></select>
        </label>
        <label>难度
          <select v-model="difficulty" @change="load"><option value="">全部</option><option value="1">1</option><option value="2">2</option><option value="3">3</option></select>
        </label>
        <button @click="load">查询</button>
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
const keyword = ref(''); const type = ref(''); const difficulty = ref('');
async function load() {
  error.value = '';
  const p: string[] = [];
  if (status.value) p.push(`status=${encodeURIComponent(status.value)}`);
  if (keyword.value) p.push(`q=${encodeURIComponent(keyword.value)}`);
  if (type.value) p.push(`type=${encodeURIComponent(type.value)}`);
  if (difficulty.value) p.push(`difficulty=${encodeURIComponent(difficulty.value)}`);
  try { const r = await api.get<any>(`/api/questions${p.length ? '?' + p.join('&') : ''}`); list.value = r.questions; total.value = r.total; } catch (e: any) { error.value = e.message; }
}
async function act(id: string, action: string) { try { await api.post(`/api/questions/${id}/${action}`, {}); await load(); } catch (e: any) { error.value = e.message; } }
async function seed() { try { await api.post('/api/questions/seed?bulk=1', {}); await load(); } catch (e: any) { error.value = e.message; } }
onMounted(load);
</script>
