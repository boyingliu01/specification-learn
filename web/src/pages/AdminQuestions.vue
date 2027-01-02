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
        <button @click="openCreate">新建题目</button>
        <button class="secondary" @click="seed">导入示例种子</button>
        <span class="meta">共 {{ total }} 题</span>
      </div>
      <div v-if="error" class="err">{{ error }}</div>
      <div v-if="msg" class="ok">{{ msg }}</div>
      <table>
        <thead><tr><th>ID</th><th>主题</th><th>题型</th><th>必考</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>
          <tr v-for="q in list" :key="q.id">
            <td>{{ q.id }}</td><td>{{ q.dimension }}</td><td>{{ q.type }}</td><td>{{ q.mustKnow ? '★' : '' }}</td><td>{{ q.status }}</td>
            <td>
              <button class="secondary" @click="openEdit(q.id)">编辑</button>
              <button v-if="q.status === 'draft' || q.status === 'review'" @click="act(q.id, 'review')">送审</button>
              <button v-if="q.status === 'review' || q.status === 'draft'" @click="act(q.id, 'publish')">发布</button>
              <button v-if="q.status === 'published'" @click="act(q.id, 'retire')">退役</button>
              <button v-if="q.status === 'published'" class="secondary" @click="revise(q.id)">修订</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="showForm" class="card">
      <h2>{{ editingId ? '编辑题目 ' + editingId : '新建题目' }}</h2>
      <div class="row">
        <label>ID <input v-model="form.id" :disabled="!!editingId" /></label>
        <label>题型
          <select v-model="form.type"><option>single</option><option>multi</option><option>truefalse</option><option>scenario</option><option>ordering</option><option>feynman</option></select>
        </label>
        <label>主题 <input v-model="form.dimension" /></label>
        <label>难度 <select v-model.number="form.difficulty"><option :value="1">1</option><option :value="2">2</option><option :value="3">3</option></select></label>
        <label><input type="checkbox" v-model="form.must_know" /> 必考</label>
      </div>
      <label>题干<textarea v-model="form.prompt" rows="2"></textarea></label>
      <label>选项（每行一个，非选择题留空）<textarea v-model="form.optionsText" rows="3"></textarea></label>
      <label>排序项（每行一个，ordering 题型用）<textarea v-model="form.itemsText" rows="2"></textarea></label>
      <label>答案（ordering 用 JSON 数组或每行一项）<textarea v-model="form.answer" rows="2"></textarea></label>
      <label>解析<textarea v-model="form.explanation" rows="2"></textarea></label>
      <label>出处 <input v-model="form.source" style="width:60%" /></label>
      <label>规范链接（http/https） <input v-model="form.source_url" style="width:60%" placeholder="https://..." /></label>
      <label>标签（逗号分隔） <input v-model="form.tagsText" /></label>
      <label>复述要点（每行一条，feynman 用）<textarea v-model="form.rubricText" rows="2"></textarea></label>
      <div class="row">
        <button :disabled="saving" @click="save">{{ saving ? '保存中…' : '保存' }}</button>
        <button class="secondary" @click="showForm = false">取消</button>
      </div>
    </div>

    <div class="card">
      <h2>批量导入（JSON）</h2>
      <p class="meta">粘贴题目数组或 {"questions":[...]}（字段：id/type/dimension/difficulty/prompt/options/answer/explanation/source/source_url/tags/must_know/items/rubric/time_limit_sec）</p>
      <textarea v-model="importText" rows="6" placeholder='[{"id":"q-1","type":"single","dimension":"审批流程","difficulty":2,"prompt":"...","options":["A","B"],"answer":"A","explanation":"...","source":"..."}]'></textarea>
      <div class="row">
        <button @click="doImport">导入</button>
        <span class="meta">{{ importMsg }}</span>
      </div>
    </div>
  </div>
</template>
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { api } from '../api.js';

const list = ref<any[]>([]); const total = ref(0); const status = ref(''); const error = ref('');
const keyword = ref(''); const type = ref(''); const difficulty = ref('');
const msg = ref('');
const showForm = ref(false); const editingId = ref(''); const saving = ref(false);
const importText = ref(''); const importMsg = ref('');
const form = reactive({
  id: '', type: 'single', dimension: '', difficulty: 2, must_know: false,
  prompt: '', optionsText: '', itemsText: '', answer: '', explanation: '', source: '', source_url: '', tagsText: '', rubricText: '',
});

function splitLines(s: string): string[] { return s.split('\n').map((x) => x.trim()).filter(Boolean); }
function splitTags(s: string): string[] { return s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean); }
function resetForm() {
  form.id = ''; form.type = 'single'; form.dimension = ''; form.difficulty = 2; form.must_know = false;
  form.prompt = ''; form.optionsText = ''; form.itemsText = ''; form.answer = ''; form.explanation = ''; form.source = ''; form.source_url = ''; form.tagsText = ''; form.rubricText = '';
}
function openCreate() { editingId.value = ''; resetForm(); showForm.value = true; msg.value = ''; }
async function openEdit(id: string) {
  error.value = '';
  try {
    const r = await api.get<any>(`/api/questions/${encodeURIComponent(id)}`);
    const q = r.question;
    editingId.value = q.id; form.id = q.id; form.type = q.type; form.dimension = q.dimension; form.difficulty = q.difficulty; form.must_know = !!q.mustKnow;
    form.prompt = q.prompt; form.optionsText = (q.options ?? []).join('\n'); form.itemsText = (q.items ?? []).join('\n');
    form.answer = Array.isArray(q.answer) ? JSON.stringify(q.answer) : String(q.answer ?? ''); form.explanation = q.explanation ?? '';
    form.source = q.source ?? ''; form.source_url = q.sourceUrl ?? ''; form.tagsText = (q.tags ?? []).join(','); form.rubricText = (q.rubric ?? []).join('\n');
    showForm.value = true; msg.value = '';
  } catch (e: any) { error.value = e.message; }
}
function buildPayload(): Record<string, unknown> {
  const body: Record<string, unknown> = {
    type: form.type, dimension: form.dimension, difficulty: Number(form.difficulty), prompt: form.prompt,
    explanation: form.explanation, source: form.source, source_url: form.source_url.trim(), tags: splitTags(form.tagsText), must_know: form.must_know,
  };
  const t = form.type;
  const rawAnswer = form.answer.trim();
  if (t === 'ordering') {
    let ans: unknown = rawAnswer;
    if (rawAnswer.startsWith('[')) { try { ans = JSON.parse(rawAnswer); } catch { ans = splitLines(rawAnswer); } }
    body.answer = ans;
  } else {
    body.answer = form.answer;
  }
  if (form.optionsText.trim()) body.options = splitLines(form.optionsText);
  if (form.itemsText.trim()) body.items = splitLines(form.itemsText);
  if (form.rubricText.trim()) body.rubric = splitLines(form.rubricText);
  if (!editingId.value) body.id = form.id.trim();
  return body;
}
async function save() {
  saving.value = true; error.value = ''; msg.value = '';
  try {
    const body = buildPayload();
    if (editingId.value) await api.patch(`/api/questions/${encodeURIComponent(editingId.value)}`, body);
    else await api.post('/api/questions', body);
    msg.value = editingId.value ? '已保存' : '已创建';
    showForm.value = false;
    await load();
  } catch (e: any) { error.value = e.message; } finally { saving.value = false; }
}
async function load() {
  error.value = '';
  const p: string[] = [];
  if (status.value) p.push(`status=${encodeURIComponent(status.value)}`);
  if (keyword.value) p.push(`q=${encodeURIComponent(keyword.value)}`);
  if (type.value) p.push(`type=${encodeURIComponent(type.value)}`);
  if (difficulty.value) p.push(`difficulty=${encodeURIComponent(difficulty.value)}`);
  try { const r = await api.get<any>(`/api/questions${p.length ? '?' + p.join('&') : ''}`); list.value = r.questions; total.value = r.total; } catch (e: any) { error.value = e.message; }
}
async function act(id: string, action: string) { try { await api.post(`/api/questions/${encodeURIComponent(id)}/${action}`, {}); await load(); } catch (e: any) { error.value = e.message; } }
async function revise(id: string) { try { await api.post(`/api/questions/${encodeURIComponent(id)}/revise`, { patch: {} }); await load(); } catch (e: any) { error.value = e.message; } }
async function seed() { try { await api.post('/api/questions/seed?bulk=1', {}); await load(); } catch (e: any) { error.value = e.message; } }
async function doImport() {
  importMsg.value = '';
  try {
    const parsed = JSON.parse(importText.value);
    const r = await api.post<any>('/api/questions/import', parsed);
    importMsg.value = `导入完成：${JSON.stringify(r)}`;
    await load();
  } catch (e: any) { importMsg.value = e.message; }
}
onMounted(load);
</script>
