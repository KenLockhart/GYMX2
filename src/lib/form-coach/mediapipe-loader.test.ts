import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDetectorLoader, FORM_COACH_ASSET_PATHS, FORM_COACH_WASM_BASE_PATH } from "./detector-loader";
import { loadMediaPipeSdk } from "./mediapipe-loader";

const visionMocks = vi.hoisted(() => ({
  forVisionTasks: vi.fn(),
  createFromOptions: vi.fn(),
}));

vi.mock("@mediapipe/tasks-vision", () => ({
  FilesetResolver: { forVisionTasks: visionMocks.forVisionTasks },
  PoseLandmarker: { createFromOptions: visionMocks.createFromOptions },
}));

function createLoader(gpuCanvas?: object) {
  const allowedPaths: string[] = [];
  const sdk = loadMediaPipeSdk;
  const detectorLoader = createDetectorLoader({
    installRequestGuard: vi.fn(),
    isAssetAllowed(path) {
      allowedPaths.push(path);
      return true;
    },
    loadSdk: sdk,
    createGpuCanvas: () => gpuCanvas ?? { kind: "mock-gpu-canvas" },
    disposeGpuAttempt: vi.fn(() => true),
  });
  return { detectorLoader, allowedPaths };
}

beforeEach(() => {
  visionMocks.forVisionTasks.mockReset();
  visionMocks.createFromOptions.mockReset();
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => vi.unstubAllGlobals());

describe("self-hosted MediaPipe loader adapter", () => {
  it("uses exact local Lite paths and falls back from GPU to CPU without network access", async () => {
    const fileset = { id: "mock-fileset" };
    const cpuDetector = { close: vi.fn() };
    const gpuCanvas = { kind: "mock-gpu-canvas" };
    visionMocks.forVisionTasks.mockResolvedValue(fileset);
    visionMocks.createFromOptions
      .mockRejectedValueOnce(new Error("mock GPU initialization failure"))
      .mockResolvedValueOnce(cpuDetector);
    const { detectorLoader, allowedPaths } = createLoader(gpuCanvas);

    const result = await detectorLoader.start("lite");

    expect(result).toMatchObject({ status: "ready", model: "lite", delegate: "CPU", detector: cpuDetector });
    expect(allowedPaths).toEqual([
      FORM_COACH_ASSET_PATHS.wasmModuleLoader,
      FORM_COACH_ASSET_PATHS.wasmModuleBinary,
      FORM_COACH_ASSET_PATHS.liteModel,
    ]);
    expect(visionMocks.forVisionTasks).toHaveBeenCalledWith(FORM_COACH_WASM_BASE_PATH, true);
    expect(visionMocks.createFromOptions).toHaveBeenNthCalledWith(1, fileset, expect.objectContaining({
      baseOptions: { modelAssetPath: FORM_COACH_ASSET_PATHS.liteModel, delegate: "GPU" },
      canvas: gpuCanvas,
      runningMode: "VIDEO",
      numPoses: 1,
      outputSegmentationMasks: false,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    }));
    expect(visionMocks.createFromOptions).toHaveBeenNthCalledWith(2, fileset, expect.objectContaining({
      baseOptions: { modelAssetPath: FORM_COACH_ASSET_PATHS.liteModel, delegate: "CPU" },
      runningMode: "VIDEO",
      numPoses: 1,
      outputSegmentationMasks: false,
    }));
    expect(visionMocks.createFromOptions.mock.calls[1]?.[1]).not.toHaveProperty("canvas");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses the exact local Full model path on a CPU-only load", async () => {
    const fileset = { id: "mock-full-fileset" };
    const detector = { close: vi.fn() };
    visionMocks.forVisionTasks.mockResolvedValue(fileset);
    visionMocks.createFromOptions.mockResolvedValue(detector);
    const { detectorLoader, allowedPaths } = createLoader();

    const result = await detectorLoader.start("full", true);

    expect(result).toMatchObject({ status: "ready", model: "full", delegate: "CPU", detector });
    expect(allowedPaths).toEqual([
      FORM_COACH_ASSET_PATHS.wasmModuleLoader,
      FORM_COACH_ASSET_PATHS.wasmModuleBinary,
      FORM_COACH_ASSET_PATHS.fullModel,
    ]);
    expect(visionMocks.forVisionTasks).toHaveBeenCalledWith(FORM_COACH_WASM_BASE_PATH, true);
    expect(visionMocks.createFromOptions).toHaveBeenCalledWith(fileset, expect.objectContaining({
      baseOptions: { modelAssetPath: FORM_COACH_ASSET_PATHS.fullModel, delegate: "CPU" },
      runningMode: "VIDEO",
      numPoses: 1,
      outputSegmentationMasks: false,
    }));
    expect(visionMocks.createFromOptions.mock.calls[0]?.[1]).not.toHaveProperty("canvas");
    expect(fetch).not.toHaveBeenCalled();
  });
});
