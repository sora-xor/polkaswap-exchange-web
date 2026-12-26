<template>
  <div ref="container" class="qr-code-container">
    <s-dropdown
      type="ellipsis"
      placement="bottom-end"
      class="qr-code-dropdown"
      popper-class="qr-code-dropdown__menu"
      tabindex="-1"
      @update:show="handleMenuVisibility"
      @select="handleSelect"
    >
      <slot name="trigger" :expanded="expanded">
        <s-button
          v-bind="{ type: 'action', size: 'small', ...$attrs }"
          :tooltip="t('code.upload')"
          :aria-label="t('code.upload')"
          aria-haspopup="menu"
          :aria-expanded="expanded"
          rounded
          class="qr-code-button"
        >
          <s-icon name="basic-scan-24" size="16"></s-icon>
        </s-button>
      </slot>
      <template #menu>
        <s-dropdown-item
          ref="firstSource"
          icon="basic-dashboard-24"
          :value="scanTypes.FILE"
          class="qr-code-dropdown__item"
        >
          {{ t('code.import') }}
        </s-dropdown-item>
        <s-dropdown-item icon="camera-16" :value="scanTypes.STREAM" class="qr-code-dropdown__item">
          {{ t('code.scan') }}
        </s-dropdown-item>
      </template>
    </s-dropdown>

    <input ref="input" type="file" class="qr-code-file" @change="handleFileInput" />

    <dialog-base v-model:visible="scanerDialog" :title="t('code.upload')">
      <div class="qr-code-stream">
        <video :key="scanGeneration" ref="preview" class="qr-code-stream-video"></video>
        <div class="mask">
          <div class="mask-box">
            <div class="mask-box-angle top-left"></div>
            <div class="mask-box-angle top-right"></div>
            <div class="mask-box-angle bottom-left"></div>
            <div class="mask-box-angle bottom-right"></div>
            <div class="mask-box-line"></div>
          </div>
          <div class="mask-bg"></div>
        </div>
      </div>
      <template #footer>
        <s-select
          v-if="multipleMediaDevices"
          v-model="selectedDeviceId"
          :label="t('code.camera')"
          :options="mediaDeviceOptions"
          border-radius="mini"
          popper-class="device-select-popper"
          @update:model-value="handleChangeDevice"
        ></s-select>
      </template>
    </dialog-base>

    <notification-enabling-page v-if="permissionDialogVisibility">{{
      t('code.allowanceRequest')
    }}</notification-enabling-page>
  </div>
</template>

<script setup lang="ts">
import { BrowserQRCodeReader } from '@zxing/browser';
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';

import { useWalletStore } from '@/stores/wallet';

import { useCameraPermission } from '../../composables/useCameraPermission';
import { useWalletTranslation } from '../../composables/useWalletTranslation';
import DialogBase from '../DialogBase.vue';
import NotificationEnablingPage from '../NotificationEnablingPage.vue';

import type { IScannerControls } from '@zxing/browser';

enum SCAN_TYPES {
  FILE = 'file',
  STREAM = 'stream',
}

const reader = new BrowserQRCodeReader();

const emit = defineEmits<{
  change: [value: Nullable<string>];
}>();

const { t } = useWalletTranslation();
const walletStore = useWalletStore();
const { permissionDialogVisibility, checkMediaDevicesAllowance } = useCameraPermission();

const container = ref<HTMLElement>();
const firstSource = ref<{ $el: HTMLElement }>();
const expanded = ref(false);
const input = ref<HTMLInputElement>();
const preview = ref<HTMLVideoElement>();
const scanTypes = SCAN_TYPES;
const mediaDevices = ref<MediaDeviceInfo[]>([]);
const selectedDeviceId = ref<Nullable<string>>(null);
let scanProcess: IScannerControls | undefined;
const scanGeneration = ref(0);
let fileRequest: number | undefined;
const scanDialogVisibility = ref(false);

const scanerDialog = computed({
  get: (): boolean => scanDialogVisibility.value,
  set: (flag: boolean): void => {
    scanDialogVisibility.value = flag;

    if (!flag) {
      stopScanProcess();
    }
  },
});

const multipleMediaDevices = computed(() => mediaDevices.value.length > 1);
const mediaDeviceOptions = computed(() =>
  mediaDevices.value.map((device) => ({
    label: device.label,
    value: device.deviceId,
  }))
);

/** Keep the teleported menu reachable from either the default button or the asset action trigger. */
function handleMenuVisibility(visible: boolean): void {
  expanded.value = visible;
  if (visible) {
    void nextTick(() => firstSource.value?.$el.focus({ preventScroll: true }));
  } else if (firstSource.value?.$el.parentElement?.contains(document.activeElement)) {
    container.value?.querySelector('button')?.focus({ preventScroll: true });
  }
}

function handleSelect(value: SCAN_TYPES): void {
  if (value === SCAN_TYPES.FILE) {
    openFileInput();
  } else {
    void openScanDialog();
  }
}

/** A permission request or device list can resolve after selecting another source or wallet. */
async function openScanDialog(): Promise<void> {
  scanerDialog.value = false;
  const request = scanGeneration.value;
  const current = () => request === scanGeneration.value;
  try {
    const allowed = await checkMediaDevicesAllowance('QRcode', current);
    if (!current() || !allowed) return;

    const devices = await BrowserQRCodeReader.listVideoInputDevices();
    if (!current() || !devices.length) return;

    mediaDevices.value = devices;
    scanerDialog.value = true;
    await handleChangeDevice(devices[0].deviceId);
  } catch (error) {
    if (!current()) return;
    console.error('[QR Code]: Scan error.', error);
    scanerDialog.value = false;
  }
}

/** Use a fresh preview because stopping an obsolete ZXing controller clears its video element. */
async function handleChangeDevice(deviceId: string): Promise<void> {
  if (!scanerDialog.value || !deviceId) return;
  stopScanProcess();
  selectedDeviceId.value = deviceId;
  const request = scanGeneration.value;
  await nextTick();
  if (request !== scanGeneration.value || !preview.value) return;

  try {
    const controls = await reader.decodeFromVideoDevice(deviceId, preview.value, (result) => {
      if (!result || request !== scanGeneration.value) return;
      scanerDialog.value = false;
      emit('change', result.getText());
    });
    if (request !== scanGeneration.value) controls.stop();
    else scanProcess = controls;
  } catch (error) {
    if (request !== scanGeneration.value) return;
    console.error('[QR Code]: Scan error.', error);
    scanerDialog.value = false;
  }
}

/** Invalidate callbacks before stopping a camera, including when its controls are still pending. */
function stopScanProcess(): void {
  scanGeneration.value += 1;
  permissionDialogVisibility.value = false;
  scanProcess?.stop();
  scanProcess = undefined;
}

watch(
  () => walletStore.address,
  () => {
    scanerDialog.value = false;
  },
  { flush: 'sync' }
);
onBeforeUnmount(stopScanProcess);

function openFileInput(): void {
  scanerDialog.value = false;
  fileRequest = scanGeneration.value;
  input.value?.click();
}

function resetFileInput(): void {
  if (input.value) {
    input.value.value = '';
  }
}

/** Ignore cancelled selections and images that finish decoding for an earlier request. */
async function handleFileInput(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement)?.files?.[0];
  const stale = fileRequest !== undefined && fileRequest !== scanGeneration.value;
  fileRequest = undefined;
  resetFileInput();
  if (stale || !file) return;

  scanerDialog.value = false;
  const request = scanGeneration.value;
  const value = await new Promise<Nullable<string>>((resolve) => {
    const fileReader = new FileReader();

    fileReader.addEventListener('load', async () => {
      if (request !== scanGeneration.value) return resolve(null);
      try {
        const base64 = fileReader.result as string;
        const result = await reader.decodeFromImageUrl(base64);
        resolve(result.getText());
      } catch {
        resolve(null);
      }
    });
    fileReader.addEventListener('error', () => resolve(null));
    fileReader.addEventListener('abort', () => resolve(null));

    fileReader.readAsDataURL(file);
  });

  if (request === scanGeneration.value) emit('change', value);
}
</script>

<style lang="scss">
.qr-code-dropdown {
  &__menu {
    @include popper-content;
    padding: 0;
  }

  &__item.el-dropdown-menu__item {
    min-height: var(--s-size-medium);
    padding: $inner-spacing-mini $inner-spacing-medium;
    font-size: var(--s-font-size-small);
    line-height: var(--s-line-height-medium);
    overflow-wrap: anywhere;
    cursor: pointer;
    -webkit-user-select: none;
    user-select: none;

    & > i {
      color: var(--s-color-base-content-tertiary);
    }

    &:hover,
    &:focus-visible {
      background-color: var(--s-color-base-background-hover);
    }
  }
}
</style>

<style lang="scss" scoped>
@use 'sass:list';
$mask-box-border: 2px solid var(--s-color-theme-accent);
$mask-background-color: rgba(13, 13, 13, 0.5);
$mask-box-angles: (
  'top-left': (
    'top',
    'left',
  ),
  'top-right': (
    'top',
    'right',
  ),
  'bottom-left': (
    'bottom',
    'left',
  ),
  'bottom-right': (
    'bottom',
    'right',
  ),
);

.qr-code {
  &-container {
    display: inline-block;
  }

  &-file {
    display: none;
  }

  &-stream {
    position: relative;
    overflow: hidden;
    border-radius: var(--s-border-radius-small);
    width: 100%;
    padding-top: 100%;

    &-video {
      position: absolute;
      left: 50%;
      top: 0;
      height: 100%;
      transform: translateX(-50%);
    }
  }
}

.device-select {
  display: flex;
  flex-direction: column;
}

.mask {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 100%;
  padding-top: 100%;

  &-bg {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    height: 100%;
    clip-path: polygon(0% 0%, 0% 100%, 25% 100%, 25% 25%, 75% 25%, 75% 75%, 25% 75%, 25% 100%, 100% 100%, 100% 0%);
    background-color: $mask-background-color;
  }

  &-box {
    position: absolute;
    top: 25%;
    left: 25%;
    width: 50%;
    height: 50%;

    &-line {
      width: 100%;
      height: 100%;
      border-bottom: $mask-box-border;
      animation: radar 4s infinite;
      animation-timing-function: cubic-bezier(0.5, 0, 0.5, 1);
    }

    &-angle {
      position: absolute;
      width: 15%;
      height: 15%;

      @each $class, $angle in $mask-box-angles {
        &.#{$class} {
          #{list.nth($angle, 1)}: 0;
          #{list.nth($angle, 2)}: 0;
          border-#{list.nth($angle, 2)}: $mask-box-border;
          border-#{list.nth($angle, 1)}: $mask-box-border;
          border-#{list.nth($angle, 1)}-#{list.nth($angle, 2)}-radius: 4px;
        }
      }
    }
  }
}

@keyframes radar {
  0% {
    transform: translateY(-75%);
  }

  50% {
    transform: translateY(-25%);
  }

  100% {
    transform: translateY(-75%);
  }
}
</style>
