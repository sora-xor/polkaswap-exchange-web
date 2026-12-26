<template>
  <dialog-base
    :visible="isVisible"
    :show-close-button="inviteUnavailable"
    custom-class="dialog--confirm-invite-user"
    @update:visible="setDialogVisible"
  >
    <div class="invite-user-icon" :class="{ 'invite-user-icon--error': hasReferrer }">
      <s-icon :name="iconName" :size="iconSize"></s-icon>
    </div>
    <p class="invite-user-title">
      {{ t(`referralProgram.confirm.${hasReferrer ? 'hasReferrer' : 'invite'}Title`) }}
    </p>
    <p class="invite-user-description">
      {{ t(`referralProgram.confirm.${hasReferrer ? 'hasReferrer' : 'invite'}Description`) }}
    </p>
    <template #footer>
      <s-button
        class="s-typography-button--large"
        :type="hasReferrer ? 'secondary' : 'primary'"
        :disabled="loading || inviteUnavailable"
        @click="handleConfirmInviteUser"
      >
        {{ t(`referralProgram.confirm.${hasReferrer ? 'ok' : 'signInvitation'}`) }}
      </s-button>
      <div v-if="inviteUnavailable" class="invite-user-free-charge">{{ t('noDataText') }}</div>
      <div v-else-if="!hasReferrer" class="invite-user-free-charge">
        <s-icon class="invite-user-info" name="basic-check-mark-24" size="10px"></s-icon>
        <span>{{ t('referralProgram.confirm.freeOfCharge') }}</span>
      </div>
    </template>
  </dialog-base>
</template>

<script setup lang="ts">
import { api } from '@/lib/soraneo-wallet/src/api';
import { computed } from 'vue';

import { useTransaction } from '@/composables/useTransaction';
import { useTranslation } from '@/composables/useTranslation';
import { useReferralsStore } from '@/stores/referrals';
import { useWalletStore } from '@/stores/wallet';
import WalletComponentDialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';

defineOptions({
  name: 'ReferralsConfirmInviteUser',
  components: {
    DialogBase: WalletComponentDialogBase,
  },
});

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'confirm', value?: boolean): void;
}>();

const isVisible = defineModel<boolean>('visible', { default: false });
const { loading, withNotifications } = useTransaction();
const { t } = useTranslation();
const referralsStore = useReferralsStore();
const walletStore = useWalletStore();

const referrer = computed(() => referralsStore.referrer);
const storageReferrer = computed(() => referralsStore.storageReferrer);

const hasReferrer = computed(() => Boolean(referrer.value));
const invitation = computed(() => ({
  address: walletStore.address,
  source: walletStore.accountSource,
  network: walletStore.soraNetwork,
  fee: walletStore.networkFees?.ReferralSetInvitedUser,
  referrer: storageReferrer.value,
}));
const inviteUnavailable = computed(
  () =>
    !hasReferrer.value &&
    (!walletStore.isLoggedIn ||
      !invitation.value.address ||
      !invitation.value.referrer ||
      !/^\d+$/.test(invitation.value.fee ?? ''))
);
const iconName = computed(() => (hasReferrer.value ? 'notifications-alert-triangle-24' : 'finance-PSWAP-24'));
const iconSize = computed(() => (hasReferrer.value ? 64 : 40));

/** Clear a dismissed invitation before the shell unmounts the dialog so the same code can be retried. */
const setDialogVisible = (visible: boolean) => {
  if (!visible && storageReferrer.value) referralsStore.resetStorageReferrer();
  isVisible.value = visible;
};

/** Recheck the invitation after wallet authorization before assigning a referrer. */
const handleConfirmInviteUser = async () => {
  if (!isVisible.value || loading.value || inviteUnavailable.value) return;
  if (!hasReferrer.value) {
    const reviewed = invitation.value;
    referralsStore.approveReferrer(true);
    try {
      const result = await withNotifications(async () => {
        if (
          !isVisible.value ||
          hasReferrer.value ||
          inviteUnavailable.value ||
          invitation.value !== reviewed ||
          api.address !== reviewed.address
        ) {
          throw new Error('transaction.statuses.failed');
        }
        await api.referralSystem.setInvitedUser(reviewed.referrer);
      });

      if (!result.submitted || invitation.value !== reviewed) {
        if (reviewed.address === walletStore.address) referralsStore.approveReferrer(false);
        return;
      }

      emit('confirm', true);
    } catch {
      if (reviewed.address === walletStore.address) referralsStore.approveReferrer(false);
      return;
    }
  } else {
    emit('confirm');
  }

  setDialogVisible(false);
};

defineExpose({
  handleConfirmInviteUser,
  isVisible,
});
</script>

<style lang="scss" scoped>
$invite-user-icon-size: 64px;

.invite-user {
  &-icon {
    margin-right: auto;
    margin-left: auto;
    margin-bottom: $inner-spacing-medium;
    height: #{$invite-user-icon-size};
    width: #{$invite-user-icon-size};
    display: flex;
    justify-content: center;
    align-items: center;
    background-color: var(--s-color-status-error);
    border-radius: 50%;
    > i {
      color: var(--s-color-base-on-accent);
    }
    &--error {
      background-color: transparent;
      > i {
        color: var(--s-color-status-error);
      }
    }
  }
  &-title,
  &-description,
  &-free-charge {
    text-align: center;
    font-weight: 300;
  }
  &-title {
    margin-bottom: $inner-spacing-small;
    font-size: var(--s-heading3-font-size);
    line-height: var(--s-line-height-small);
    letter-spacing: var(--s-letter-spacing-mini);
  }
  &-description,
  &-free-charge {
    font-size: var(--s-font-size-small);
    line-height: var(--s-line-height-medium);
  }
  &-free-charge {
    margin-top: $inner-spacing-small;
    display: flex;
    justify-content: center;
  }
  &-info.s-icon-basic-check-mark-24 {
    margin-right: calc(#{$inner-spacing-small} / 2);
    line-height: var(--s-line-height-big);
    color: var(--s-color-status-info);
  }
}
</style>
