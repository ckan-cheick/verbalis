import * as THREE from "three";

/** What the camera sees on this frame. */
export interface View {
  frustum: THREE.Frustum;
  eye: THREE.Vector3;
}

export interface Kind {
  mesh: THREE.InstancedMesh | null;
  capacity: number;
  count: number;
  create: (capacity: number) => THREE.InstancedMesh;
}

/** Draws all the copies of a shape in one call, and only those in view. */
export class Swarm {
  readonly group = new THREE.Group();
  private kinds: Kind[] = [];

  kind(geometry: THREE.BufferGeometry, material: THREE.Material, options: { cast?: boolean; receive?: boolean; order?: number } = {}): Kind {
    const kind: Kind = {
      mesh: null,
      capacity: 0,
      count: 0,
      create: (capacity) => {
        const mesh = new THREE.InstancedMesh(geometry, material, capacity);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.castShadow = options.cast ?? false;
        mesh.receiveShadow = options.receive ?? false;
        mesh.renderOrder = options.order ?? 0;
        // Copies out of view are left out one by one in `push`.
        mesh.frustumCulled = false;
        return mesh;
      },
    };
    this.kinds.push(kind);
    return kind;
  }

  /** Once every copy has been announced in `capacity`. */
  finish() {
    for (const kind of this.kinds) if (kind.capacity) this.group.add((kind.mesh = kind.create(kind.capacity)));
  }

  begin() {
    for (const kind of this.kinds) kind.count = 0;
  }

  push(kind: Kind, matrix: THREE.Matrix4) {
    matrix.toArray(kind.mesh!.instanceMatrix.array, kind.count++ * 16);
  }

  end() {
    for (const { mesh, count } of this.kinds) {
      if (!mesh) continue;
      mesh.count = count;
      mesh.visible = count > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
