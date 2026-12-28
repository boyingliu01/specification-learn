<template>
  <div class="card">
    <h2>登录</h2>
    <p v-if="identity" class="ok">当前身份：{{ identity.user_id }}（{{ identity.role }}） <a href="#/practice">进入应用</a></p>
    <div v-if="config.oauthEnabled">
      <p>请使用钉钉账号登录。</p>
      <a class="btn" href="/auth/login">使用钉钉登录</a>
    </div>
    <div v-if="config.devLogin">
      <h3>开发/演示登录</h3>
      <div class="row">
        <label>用户 ID <input v-model="userId" placeholder="admin" /></label>
        <button @click="devLogin">开发登录</button>
      </div>
      <p class="meta">用户角色由 BOOTSTRAP_USERS 或「用户管理」中的角色决定。</p>
    </div>
    <p v-if="!config.oauthEnabled && !config.devLogin" class="err">
      未配置登录方式：请设置 DINGTALK_CLIENT_ID / DINGTALK_CLIENT_SECRET / DINGTALK_REDIRECT_URI，或（仅开发/演示）设置 AUTH_DEV_LOGIN=1 后重启服务。
    </p>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { getIdentity, type Identity } from '../state.js';

const identity = ref<Identity | null>(getIdentity());
const config = ref({ oauthEnabled: false, devLogin: false });
const userId = ref('admin');
onMounted(async () => {
  try {
    const res = await fetch('/auth/config');
    if (res.ok) {
      const j = await res.json() as { oauthEnabled?: boolean; devLogin?: boolean };
      config.value = { oauthEnabled: Boolean(j.oauthEnabled), devLogin: Boolean(j.devLogin) };
    }
  } catch { /* ignore */ }
});
function devLogin() {
  if (!userId.value.trim()) return;
  location.href = `/auth/dev-login?user=${encodeURIComponent(userId.value.trim())}`;
}
</script>
