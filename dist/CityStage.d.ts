import * as React from 'react';
interface StageProps {
    rootRef: React.RefObject<HTMLElement | null>;
    size: {
        width: number;
        height: number;
        dpr: number;
    };
    input: {
        x: number;
        y: number;
        active: boolean;
    };
    seed: number;
    reducedMotion: boolean;
    screenshot: string;
    screenshotX: number;
    screenshotY: number;
    screenshotZ: number;
    screenshotScale: number;
    screenshotTilt: number;
    screenEmissive: number;
    towerCount: number;
    towerSpacing: number;
    towerWidth: number;
    heightVariation: number;
    centerBoost: number;
    animSpeed: number;
    animAmplitude: number;
    lowColor: string;
    highColor: string;
    topGlow: number;
    fogDensity: number;
    fogColor: string;
    groundColor: string;
    bgColor: string;
    transparentBackground: boolean;
    cameraPitch: number;
    cameraDistance: number;
    cameraHeight: number;
    parallaxStrength: number;
}
export default function CityStage(props: StageProps): import("react/jsx-runtime").JSX.Element;
export {};
