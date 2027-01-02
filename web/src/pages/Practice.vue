<template>
  <div>
    <div class="card">
      <button class="secondary" @click="loadRecommend">按薄弱点推荐</button>
      <div v-if="recommend.length" class="rec">
        <h4>推荐练习（{{ recommend.length }}）</h4>
        <ul>
          <li v-for="r in recommend" :key="r.id" style="cursor:pointer" @click="pick(r)">
            {{ r.dimension }} · {{ r.prompt.slice(0, 40) }}
          </li>
        </ul>
      </div>
    </div>
    <div v-if="loading" class="card">加载中…</div>
    <div v-else-if="error" class="card err">{{ error }}</div>
    <div v-else-if="!question" class="card">今天没有题目了，去学习页看看吧。</div>
    <div v-else class="card">
      <div class="meta">{{ question.dimension }} · {{ question.type }} <span v-if="question.must_know" class="tag">必考</span></div>
      <h3>{{ question.prompt }}</h3>
      <div v-if="question.options" class="options">
        <label v-for="opt in question.options" :key="opt">
          <input type="radio" :value="opt" v-model="answer" /> {{ opt }}
        </label>
      </div>
      <div v-else-if="question.items">
        <p v-for="(it, i) in question.items" :key="i">{{ it }}</p>
      </div>
      <button :disabled="!answer || submitting" @click="submit">提交</button>
      <button class="secondary" @click="load">换一题</button>
      <div v-if="result" :class="result.correct ? 'ok' : 'err'">
        <p>{{ result.correct ? '答对了！' : '答错了' }}（正确答案：{{ result.answer }}）</p>
        <p>{{ result.explanation }}</p>
        <p class="meta">出处：{{ result.source }}</p>
        <p class="meta">下次复习：{{ result.memory?.due_at?.slice(0, 10) }}（间隔 {{ result.memory?.interval_days }} 天）</p>
        <div v-if="result.similar?.length"><h4>相似题</h4><ul><li v-for="s in result.similar" :key="s.id">{{ s.prompt }}</li></ul></div>
        <div class="feedback">
          <select v-model="feedbackReason" :disabled="feedbackSent">
            <option value="ambiguous">表述有歧义</option>
            <option value="wrong_answer">答案有误</option>
            <option value="outdated">内容过时</option>
            <option value="typo">错别字</option>
            <option value="other">其他</option>
          </select>
          <button class="secondary" :disabled="feedbackSent" @click="sendFeedback">{{ feedbackSent ? '已反馈' : '这题有问题' }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api, newIdempotencyKey } from '../api.js';

const props = defineProps<{ params?: Record<string, string> }>();

const loading = ref(false);
const error = ref('');
const question = ref<any>(null);
const answer = ref('');
const submitting = ref(false);
const result = ref<any>(null);
const recommend = ref<any[]>([]);
const source = ref<'micro' | 'recommend'>('micro');
const feedbackReason = ref('ambiguous');
const feedbackSent = ref(false);

async function loadRecommend() {
  try { recommend.value = (await api.get<any>('/api/practice/recommend')).items; } catch (e: any) { error.value = e.message; }
}
function pick(r: any) {
  question.value = r;
  answer.value = '';
  result.value = null;
  error.value = '';
  feedbackSent.value = false;
  source.value = 'recommend';
}
async function sendFeedback() {
  if (!question.value) return;
  try { await api.post(`/api/questions/${question.value.id}/feedback`, { reason: feedbackReason.value }); feedbackSent.value = true; } catch (e: any) { error.value = e.message; }
}
async function load() {
  loading.value = true; error.value = ''; result.value = null; answer.value = ''; feedbackSent.value = false; source.value = 'micro';
  try {
    const r = await api.get<any>('/api/practice/today?limit=1');
    question.value = r.questions?.[0] ?? null;
  } catch (e: any) { error.value = e.message; }
  loading.value = false;
}
async function submit() {
  if (!question.value || !answer.value) return;
  submitting.value = true;
  try {
    result.value = await api.post<any>('/api/practice/attempts', { question_id: question.value.id, answer: answer.value, source: source.value }, { 'idempotency-key': newIdempotencyKey() });
  } catch (e: any) { error.value = e.message; }
  submitting.value = false;
}
async function loadDeepLink(questionId: string) {
  loading.value = true; error.value = ''; result.value = null; answer.value = ''; feedbackSent.value = false; source.value = 'micro';
  try {
    const r = await api.get<any>(`/api/questions/${encodeURIComponent(questionId)}/learner`);
    question.value = r.question ?? null;
  } catch (e: any) { error.value = e.message; }
  loading.value = false;
}
onMounted(() => {
  const questionId = props.params?.question;
  if (questionId) void loadDeepLink(questionId); else void load();
});
</script>
