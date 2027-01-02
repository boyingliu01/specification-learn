<template>
  <div class="card">
    <h2>规范抽考</h2>
    <div v-if="error" class="err">{{ error }}</div>
    <div v-if="result">
      <p :class="result.passed ? 'ok' : 'err'">{{ result.passed ? '通过！' : '未通过，下次再来' }}（答对 {{ result.correct }}/{{ result.judgeable }}）</p>
      <ul>
        <li v-for="it in result.items" :key="it.question_id">
          {{ it.question_id }} — <span :class="it.correct ? 'ok' : 'err'">{{ it.correct ? '对' : '错' }}</span>
        </li>
      </ul>
      <button class="secondary" @click="reload">刷新结果</button>
    </div>
    <div v-else-if="!questions.length && nullTask">
      <p class="meta">题目已下架（{{ missing.join(', ') }}），无法作答。</p>
    </div>
    <div v-else>
      <div v-for="q in questions" :key="q.id" class="q">
        <div class="meta">{{ typeLabel(q.type) }} · {{ q.dimension }}</div>
        <div v-if="q.source" class="source-box">
          依据规范：{{ q.source }}
          <a v-if="q.source_url" :href="q.source_url" target="_blank" rel="noopener noreferrer">查看规范条款</a>
        </div>
        <h4>{{ q.prompt }}</h4>
        <div v-if="q.type === 'ordering'" class="ordering">
          <ol>
            <li v-for="(it, idx) in orderState[q.id]" :key="it">
              <span>{{ idx + 1 }}. {{ it }}</span>
              <button type="button" class="secondary" :disabled="idx === 0" @click="moveItem(q.id, idx, -1)">上移 {{ it }}</button>
              <button type="button" class="secondary" :disabled="idx === (orderState[q.id]?.length ?? 1) - 1" @click="moveItem(q.id, idx, 1)">下移 {{ it }}</button>
            </li>
          </ol>
        </div>
        <template v-else-if="q.type === 'multi'">
          <label v-for="opt in q.options ?? []" :key="opt"><input type="checkbox" :value="opt" v-model="multiState[q.id]" /> {{ opt }}</label>
        </template>
        <template v-else>
          <label v-for="opt in q.options ?? []" :key="opt"><input type="radio" :value="opt" v-model="answers[q.id]" /> {{ opt }}</label>
        </template>
        <button class="secondary" @click="flag(q.id)">这题有问题</button>
      </div>
      <button v-if="questions.length" @click="submit">提交抽考</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { api } from '../api.js';
import { typeLabel } from '../labels.js';
const props = defineProps<{ params: Record<string, string> }>();
const questions = ref<any[]>([]); const missing = ref<string[]>([]); const answers = reactive<Record<string, string | string[]>>({});
const orderState = reactive<Record<string, string[]>>({});
const multiState = reactive<Record<string, string[]>>({});
const result = ref<any>(null); const error = ref(''); const nullTask = ref(false);
onMounted(load);
async function load() {
  try {
    const r = await api.get<any>(`/api/recheck/${props.params.id}/questions`);
    questions.value = r.questions ?? [];
    missing.value = r.missing ?? [];
    for (const q of questions.value) {
      if (q.type === 'ordering') orderState[q.id] = [...(q.items ?? [])];
      if (q.type === 'multi') multiState[q.id] = [];
    }
    if (questions.value.length === 0) nullTask.value = true;
  } catch (e: any) { error.value = e.message; }
}
async function reload() {
  try { result.value = await api.get<any>(`/api/recheck/${props.params.id}/result`); } catch (e: any) { error.value = e.message; }
}
function moveItem(qid: string, index: number, delta: number) {
  const items = orderState[qid];
  if (!items) return;
  const target = index + delta;
  if (target < 0 || target >= items.length) return;
  const next = [...items];
  const [item] = next.splice(index, 1);
  if (!item) return;
  next.splice(target, 0, item);
  orderState[qid] = next;
}
async function submit() {
  try {
    const list = questions.value.map((q) => ({
      question_id: q.id,
      answer: q.type === 'ordering'
        ? (orderState[q.id] ?? [])
        : q.type === 'multi' ? (multiState[q.id] ?? []) : (answers[q.id] ?? ''),
    }));
    await api.post<any>(`/api/recheck/${props.params.id}/attempts`, { answers: list });
    await reload();
  } catch (e: any) { error.value = e.message; }
}
async function flag(qid: string) {
  try { await api.post(`/api/questions/${qid}/feedback`, { reason: 'ambiguous' }); } catch (e: any) { error.value = e.message; }
}
</script>
