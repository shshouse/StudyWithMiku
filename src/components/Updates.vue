<template>
  <div class="updates-container">
    <div class="updates-list">
      <div v-for="update in updates" :key="update.date" class="update-item">
        <div class="update-date">{{ update.date }}</div>
        <div class="update-content">
          <p v-for="(item, index) in update.content" :key="index">
            <template v-for="(part, i) in parseContent(item)" :key="i">
              <a
                v-if="part.href"
                class="update-inline-link"
                :href="part.href"
                target="_blank"
                rel="noopener noreferrer"
              >{{ part.text }}</a>
              <template v-else>{{ part.text }}</template>
            </template>
          </p>
        </div>
        <div v-if="update.images?.length" class="update-images">
          <img v-for="(img, i) in update.images" :key="i" :src="img" class="update-img" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { updates } from '../data/updates.js'

const LINK_PATTERN = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g

const parseContent = (line) => {
  const parts = []
  let last = 0
  for (const match of String(line).matchAll(LINK_PATTERN)) {
    if (match.index > last) parts.push({ text: line.slice(last, match.index) })
    parts.push({ text: match[1], href: match[2] })
    last = match.index + match[0].length
  }
  if (last < line.length) parts.push({ text: line.slice(last) })
  return parts
}
</script>

<style scoped>
.updates-container {
  color: white;
  padding: 1rem 0;
}

.updates-list {
  max-width: 600px;
  margin: 0 auto;
}

.update-item {
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  padding: 1.5rem;
  margin-bottom: 1rem;
}

.update-date {
  font-size: 0.85rem;
  color: rgba(255, 255, 255, 0.7);
  margin-bottom: 0.8rem;
  font-weight: 500;
}

.update-content p {
  margin-bottom: 0.5rem;
  font-size: 0.9rem;
  line-height: 1.5;
  opacity: 0.9;
}

.update-inline-link {
  color: #6fe0d8;
  text-decoration: underline;
  text-underline-offset: 2px;
  text-decoration-thickness: 1px;
  transition: color 0.15s ease;
}

.update-inline-link:hover {
  color: #a5f0ea;
}

.update-inline-link:focus-visible {
  outline: 2px solid #4ecdc4;
  outline-offset: 2px;
  border-radius: 3px;
}

.update-images {
  margin-top: 0.8rem;
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.update-img {
  max-width: 100%;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.15);
}

.updates-container::-webkit-scrollbar {
  width: 6px;
}

.updates-container::-webkit-scrollbar-track {
  background: rgba(255, 255, 255, 0.05);
  border-radius: 3px;
}

.updates-container::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.2);
  border-radius: 3px;
}

.updates-container::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.3);
}
</style>
