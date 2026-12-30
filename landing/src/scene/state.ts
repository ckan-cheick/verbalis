/**
 * Everything the scroll timeline can move. GSAP writes these numbers, the 3D engine reads them
 * on each frame: neither needs to know the other.
 */
export function createSceneState() {
  return {
    /** Camera position and target, in metres. */
    cx: 2.4,
    cy: 13.2,
    cz: 67,
    tx: 1.4,
    ty: 11.7,
    tz: 0,
    fov: 40,
    /** 1: the horizon goes down to leave room for the title of the first screen. */
    opening: 1,
    /** 0: camera fixed in the city. 1: camera attached to the followed motorcycle. */
    follow: 0,
    /** Light: 0 day, 1 Harmattan dust, 2 night, 3 clear morning. */
    light: 0,
    /** Speed of the background traffic. */
    pace: 1,
    /** 1 when the avenue has a red light. */
    red: 0,
    /** Opacity of the detection boxes on ordinary vehicles. */
    boxes: 0,
    /** Scroll progress of each scripted offender, in metres driven. */
    runner: 0,
    taxi: 0,
    rider: 0,
    /** Opacity of the calibrated lines. */
    stopLine: 0,
    oneWayLine: 0,
    /** 0: motorcycle only tracked. 1: missing helmet reported. */
    helmet: 0,
    /** Opacity of the plate box, then number of characters read (0 to 1). */
    plateBox: 0,
    plateRead: 0,
    /** Frame number shown under the image. */
    frame: 0,
  };
}

export type SceneState = ReturnType<typeof createSceneState>;

/** Where the scripted offenders start; the camera shots are written from these points. */
export const RUNNER_START = { x: 4.62, z: 31 };
export const STOP_LINE_Z = 10.2;
export const TAXI_START = { x: 6, z: -57 };
export const ONE_WAY_LINE_X = 27;
export const RIDER_START = { x: 5.4, z: -104 };
export const PLATE_TEXT = "AB 412 CD";
