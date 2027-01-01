const RESERVE_THRESHOLD_MS = 90_000;
const MIN_RETRY_REMAINING_MS = 15_000;
const MAX_RETRY_NUM_PREDICT = 1024;
const MAX_TIMEOUT_MS = 2_147_483_647;

function createTimeoutError(message = '로컬 모델 응답 대기 한도를 넘었습니다.') {
  return Object.assign(new Error(message), {
    name: 'TimeoutError',
    code: 'LOCAL_INFERENCE_TIMEOUT',
  });
}

function throwIfUserAborted(signal) {
  if (!signal?.aborted) return;
  if (typeof signal.throwIfAborted === 'function') {
    signal.throwIfAborted();
  }
  throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

function isTimeoutError(error) {
  return error?.name === 'TimeoutError' || error?.code === 'LOCAL_INFERENCE_TIMEOUT';
}

function resolveRetryNumPredict(options) {
  const raw = options?.num_predict;
  const parsed =
    typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '')
      ? Number(raw)
      : NaN;
  return Number.isFinite(parsed) && parsed > 0
    ? Math.min(parsed, MAX_RETRY_NUM_PREDICT)
    : MAX_RETRY_NUM_PREDICT;
}

function buildRetryRequest(payload) {
  const base = payload && typeof payload === 'object' ? payload : {};
  const baseOptions =
    base.options && typeof base.options === 'object' ? base.options : null;
  return {
    ...base,
    think: false,
    options: {
      ...baseOptions,
      num_predict: resolveRetryNumPredict(baseOptions),
    },
  };
}

function invokeWithSignal(invoke, request, newControl) {
  const signal = newControl.signal;
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'),
    );
  }
  let invokePromise;
  try {
    invokePromise = Promise.resolve(invoke(request, newControl));
  } catch (error) {
    return Promise.reject(error);
  }
  if (!signal) {
    return invokePromise;
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      queueMicrotask(() => {
        if (settled) return;
        settled = true;
        invokePromise.catch(() => {});
        reject(
          signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'),
        );
      });
    };
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    invokePromise.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

export async function retryLocalInference(payload, control, invoke) {
  if (typeof invoke !== 'function') {
    throw new TypeError('invoke must be a function');
  }

  const baseControl = control && typeof control === 'object' ? control : null;
  const userSignal = baseControl?.signal ?? null;
  const rawDeadline = baseControl?.deadline;
  const overallDeadline =
    typeof rawDeadline === 'number' && !Number.isNaN(rawDeadline)
      ? rawDeadline
      : Infinity;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    throwIfUserAborted(userSignal);

    const now = Date.now();
    const remaining = overallDeadline - now;
    if (remaining <= 0) {
      throw createTimeoutError();
    }

    const reserveRetry =
      attempt === 0 &&
      Number.isFinite(overallDeadline) &&
      remaining >= RESERVE_THRESHOLD_MS;
    const attemptBudget = reserveRetry
      ? Math.floor((remaining * 2) / 3)
      : remaining;
    const attemptDeadline = reserveRetry
      ? now + attemptBudget
      : overallDeadline;

    const request = attempt === 0 ? payload : buildRetryRequest(payload);
    const timeoutController = Number.isFinite(attemptBudget)
      ? new AbortController()
      : null;
    const internalSignal = timeoutController?.signal ?? null;
    const attemptSignal =
      userSignal && internalSignal
        ? AbortSignal.any([userSignal, internalSignal])
        : (internalSignal ?? userSignal ?? undefined);

    const newControl = {
      ...baseControl,
      signal: attemptSignal,
      deadline: attemptDeadline,
    };

    let timer = null;
    if (timeoutController) {
      const delayMs = Math.min(MAX_TIMEOUT_MS, Math.max(1, Math.ceil(attemptBudget)));
      timer = setTimeout(() => {
        timeoutController.abort(createTimeoutError());
      }, delayMs);
    }

    try {
      const result = await invokeWithSignal(invoke, request, newControl);
      throwIfUserAborted(userSignal);
      return result;
    } catch (error) {
      throwIfUserAborted(userSignal);

      const remainingAfter = overallDeadline - Date.now();
      const internalExpired = Boolean(internalSignal?.aborted && !userSignal?.aborted);
      const retryableTimeout = isTimeoutError(error) || internalExpired;

      if (remainingAfter <= 0) {
        if (error?.code === 'TASK_DEADLINE' || error?.code === 'LOCAL_INFERENCE_TIMEOUT') {
          throw error;
        }
        throw createTimeoutError();
      }

      if (attempt === 0 && retryableTimeout && remainingAfter >= MIN_RETRY_REMAINING_MS) {
        continue;
      }

      if (internalExpired && !isTimeoutError(error)) {
        throw internalSignal.reason ?? createTimeoutError();
      }
      throw error;
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }
  }
}