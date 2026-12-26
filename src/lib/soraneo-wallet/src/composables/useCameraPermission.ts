import { ref } from 'vue';

import { checkDevicesAvailability, checkCameraPermission } from '../util';

import { useNotification } from './useNotification';

export function useCameraPermission() {
  const permissionDialogVisibility = ref(false);
  const { showAppNotification, t } = useNotification();

  /** Release the permission probe before the scanner opens its own camera stream. */
  const checkMediaDevicesAllowance = async (context: string, isCurrent = () => true): Promise<boolean> => {
    try {
      const cameraAvailability = await checkDevicesAvailability();

      if (!isCurrent()) return false;
      if (!cameraAvailability) throw new Error(`[${context}]: Cannot find camera device`);

      const cameraPermission = await checkCameraPermission();

      if (!isCurrent()) return false;
      if (cameraPermission === 'denied') throw new Error(`[${context}]: Check camera browser permissions`);

      permissionDialogVisibility.value = cameraPermission !== 'granted';

      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      for (const track of stream.getTracks()) track.stop();
      return isCurrent();
    } catch (error) {
      if (!isCurrent()) return false;
      console.error(error);
      showAppNotification(t('code.allowanceError'), context === 'QRcode' ? 'error' : undefined);
      return false;
    } finally {
      if (isCurrent()) permissionDialogVisibility.value = false;
    }
  };

  return {
    permissionDialogVisibility,
    checkMediaDevicesAllowance,
  };
}
