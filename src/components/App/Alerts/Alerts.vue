<template>
  <div>
    <dialog-base
      v-model:visible="showAlertsPopup"
      :title="title"
      :show-back="showBack"
      :close-on-esc="!showAlertSelectTokenDialog"
      :tooltip="t('alerts.alertsTooltip')"
      @back="handleBack"
    >
      <alert-list v-if="step === AlertPages.AlertList" @create="handleCreate" @edit-alert="handleEdit"></alert-list>
      <create-alert
        v-else
        @back="handleBack"
        @open-select-token="openSelectTokenDialog"
        :alert-to-edit="alertToEdit"
        :selected-asset="pendingAsset"
      ></create-alert>
    </dialog-base>
    <!-- Mount after the editor in the same teleport target so the picker receives pointer events. -->
    <alerts-select-token
      v-if="showAlertSelectTokenDialog"
      v-model:visible="showAlertSelectTokenDialog"
      append-to-body
      disabled-custom
      @select="selectAsset"
    ></alerts-select-token>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';

import { AlertList, AlertsSelectToken, CreateAlert } from '@/app/shell/components';
import { useTranslation } from '@/composables/useTranslation';
import type { NumberedAlert } from '@/consts';
import { createAsyncComponent } from '@/shared/ui/async';
import { useSettingsStore } from '@/stores/settings';

import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';

enum AlertPages {
  AlertList,
  CreateAlert,
}

const DialogBase = createAsyncComponent(() => import('@/lib/soraneo-wallet/src/components/DialogBase.vue'));

const settingsStore = useSettingsStore();

const { t } = useTranslation();

const step = ref(AlertPages.AlertList);
const alertToEdit = ref<Nullable<NumberedAlert>>(null);
const showAlertSelectTokenDialog = ref(false);
const pendingAsset = ref<AccountAsset | null>(null);

const showAlertsPopup = computed({
  get: () => settingsStore.alertSettingsVisibility,
  set: (flag: boolean) => settingsStore.setAlertSettingsPopup(flag),
});

const title = computed(() =>
  step.value === AlertPages.CreateAlert ? t('alerts.alertsCreateTitle') : t('alerts.alertsTitle')
);

const showBack = computed(() => step.value === AlertPages.CreateAlert);

function openSelectTokenDialog(): void {
  showAlertSelectTokenDialog.value = true;
}

function handleCreate(): void {
  pendingAsset.value = null;
  alertToEdit.value = null;
  step.value = AlertPages.CreateAlert;
}

function handleEdit(alert: NumberedAlert): void {
  pendingAsset.value = null;
  alertToEdit.value = alert;
  step.value = AlertPages.CreateAlert;
}

function handleBack(): void {
  step.value = AlertPages.AlertList;
}

function selectAsset(selectedAsset?: AccountAsset): void {
  if (!selectedAsset) return;
  pendingAsset.value = selectedAsset;
  showAlertSelectTokenDialog.value = false;
}
</script>
