import * as React from 'react';
import CrazyGLWrapper, {
	useContent,
	useHeroReady,
	type HeroComponentProps,
} from '@crazygl/core';
import metadata from './metadata.json';
import './style.css';

/* ─────────────────────────────────────────────────────────────────────────
   Floating Metrics City

   Concept
     KPIs become tall glowing 3D towers in a dark abstract city. The
     dashboard screenshot floats above the city like a control layer.
     Vibe: data as architecture.

   Implementation
     - Two synced InstancedMeshes:
         (a) tower BODIES — BoxGeometry(towerW, 1, towerW), per-instance
             scale.y animated by sin(t/period + phase). Dark
             MeshStandardMaterial with per-instance color (cool→warm by
             height-rank).
         (b) tower TOP CAPS — thin BoxGeometry(towerW, 0.04, towerW),
             positioned at the current top of each tower each frame.
             MeshBasicMaterial-style emissive read; we use a Standard
             material with a strong emissive tint per-instance.
     - Heights = noise(x,z) + centerBoost*exp(-r²/spread²). Higher towers
       toward the screen-centre so the dashboard floats above the tallest
       cluster.
     - FogExp2 for true distance fade (atmospheric perspective).
     - Dashboard plane (MeshStandardMaterial + emissiveMap) hovers above
       the city, slightly tilted toward camera. A soft additive halo plane
       sits behind it.
     - Camera looks down at ~25-28° pitch with pointer parallax yaw.
   ───────────────────────────────────────────────────────────────────── */

const CityStage = React.lazy(() => import('./CityStage'));

function MetricsCityHero(props: HeroComponentProps) {
	const {
		size,
		input,
		seed,
		reducedMotion,
		rootRef,
		// Screenshot
		screenshot = 'https://crazygl.com/samples/screenshot-dashboard-dark-2.avif',
		screenshotX = 0,
		screenshotY = 2,
		screenshotZ = 2.2,
		screenshotScale = 1.6,
		screenshotTilt = -44,
		screenEmissive = 0.8,
		// City
		towerCount = 220,
		towerSpacing = 0.96,
		towerWidth = 0.3,
		heightVariation = 2.5,
		centerBoost = 0,
		animSpeed = 0.14,
		animAmplitude = 0.395,
		lowColor = '#3A4D7A',
		highColor = '#FFB45A',
		topGlow = 1.5,
		// Atmosphere
		fogDensity = 0.14,
		fogColor = '#06091a',
		groundColor = '#04050b',
		bgColor = '#03050c',
		transparentBackground = false,
		// Camera
		cameraPitch = 35,
		cameraDistance = 10.3,
		cameraHeight = 3.45,
		parallaxStrength = 0.5,
	} = props as any;

	const content = useContent(props);
	useHeroReady(props);
	const [mounted, setMounted] = React.useState(false);
	React.useEffect(() => setMounted(true), []);

	const stageBg = transparentBackground
		? 'transparent'
		: `radial-gradient(ellipse at 50% 55%, #0a0e1f 0%, ${bgColor} 65%, #02030a 100%)`;

	return (
		<>
			<crazygl-stage style={{ background: stageBg } as React.CSSProperties}>
				{mounted ? (
					<React.Suspense fallback={null}>
						<CityStage
							rootRef={rootRef}
							size={size}
							input={input}
							seed={seed}
							reducedMotion={reducedMotion}
							screenshot={screenshot}
							screenshotX={screenshotX}
							screenshotY={screenshotY}
							screenshotZ={screenshotZ}
							screenshotScale={screenshotScale}
							screenshotTilt={screenshotTilt}
							screenEmissive={screenEmissive}
							towerCount={towerCount}
							towerSpacing={towerSpacing}
							towerWidth={towerWidth}
							heightVariation={heightVariation}
							centerBoost={centerBoost}
							animSpeed={animSpeed}
							animAmplitude={animAmplitude}
							lowColor={lowColor}
							highColor={highColor}
							topGlow={topGlow}
							fogDensity={fogDensity}
							fogColor={fogColor}
							groundColor={groundColor}
							bgColor={bgColor}
							transparentBackground={transparentBackground}
							cameraPitch={cameraPitch}
							cameraDistance={cameraDistance}
							cameraHeight={cameraHeight}
							parallaxStrength={parallaxStrength}
						/>
					</React.Suspense>
				) : null}
			</crazygl-stage>
			<crazygl-content>
				<div className="crazygl-metrics-city-content">{content.node}</div>
			</crazygl-content>
		</>
	);
}

export { metadata };
export default function MetricsCity(props: any) {
	return <CrazyGLWrapper hero={MetricsCityHero} metadata={metadata as any} {...props} />;
}
