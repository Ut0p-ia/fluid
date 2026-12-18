'use strict';

var SandboxEditor = (function () {

    var ObjectType = {
        WATER: 'water',
        SOLID: 'solid',
        EMITTER: 'emitter',
        DRAIN: 'drain'
    };

    var TYPE_INFO = {
        water: {
            label: 'Volume Acqua',
            color: [0.20, 0.55, 0.95],
            fill: 0.28,
            hasParams: false
        },
        solid: {
            label: 'Blocco Solido',
            color: [0.62, 0.64, 0.68],
            fill: 0.30,
            hasParams: false
        },
        emitter: {
            label: 'Rubinetto Emitter',
            color: [0.15, 0.75, 0.55],
            fill: 0.25,
            hasParams: true,
            defaults: { rate: 40, initialVelocity: [0, -1, 0] }
        },
        drain: {
            label: 'Scarico Drain',
            color: [0.95, 0.45, 0.20],
            fill: 0.25,
            hasParams: true,
            defaults: { radius: 2.0 }
        }
    };

    var DEFAULT_SIZE = [6, 6, 6];

    var SELECT_COLOR = [0.35, 0.75, 1.0];

    function makeRotationMatrix (out, euler) {
        //Euler XYZ: R = Rz * Ry * Rx
        var cx = Math.cos(euler[0]), sx = Math.sin(euler[0]);
        var cy = Math.cos(euler[1]), sy = Math.sin(euler[1]);
        var cz = Math.cos(euler[2]), sz = Math.sin(euler[2]);

        out[0] = cz * cy;   out[1] = sz * cy;   out[2] = -sy;
        out[3] = cz * sx * sy - sz * cx; out[4] = sz * sx * sy + cz * cx; out[5] = cx * sy;
        out[6] = cz * sx * cy + sz * sy; out[7] = sz * sx * cy - cz * sy; out[8] = cx * cy;
        return out;
    }

    //conservative AABB of the rotated box; exact for 90-degree rotations
    function computeAABB (object) {
        var rotationMatrix = makeRotationMatrix([], object.rotation);

        var half = [object.scale[0] * 0.5, object.scale[1] * 0.5, object.scale[2] * 0.5];

        var extents = [0, 0, 0];
        for (var i = 0; i < 3; ++i) {
            extents[i] = Math.abs(rotationMatrix[i * 3 + 0] * half[0]) +
                         Math.abs(rotationMatrix[i * 3 + 1] * half[1]) +
                         Math.abs(rotationMatrix[i * 3 + 2] * half[2]);
        }

        return {
            min: [object.position[0] - extents[0], object.position[1] - extents[1], object.position[2] - extents[2]],
            max: [object.position[0] + extents[0], object.position[1] + extents[1], object.position[2] + extents[2]]
        };
    }

    function rayAABBIntersection (rayOrigin, rayDirection, aabb) {
        var lowT = -Infinity;
        var highT = Infinity;

        for (var i = 0; i < 3; ++i) {
            if (rayDirection[i] === 0) {
                if (rayOrigin[i] < aabb.min[i] || rayOrigin[i] > aabb.max[i]) return null;
                continue;
            }

            var t1 = (aabb.min[i] - rayOrigin[i]) / rayDirection[i];
            var t2 = (aabb.max[i] - rayOrigin[i]) / rayDirection[i];

            if (t1 > t2) {
                var temp = t1;
                t1 = t2;
                t2 = temp;
            }

            if (t1 > lowT) lowT = t1;
            if (t2 < highT) highT = t2;

            if (lowT > highT) return null;
        }

        if (lowT < 0) return null; //intersection behind the ray origin

        return lowT;
    }

    function quantize (x, step) {
        return Math.round(x / step) * step;
    }

    function SandboxEditor (canvas, wgl, projectionMatrix, camera, gridDimensions, onLoaded, onChange) {
        this.canvas = canvas;
        this.wgl = wgl;
        this.projectionMatrix = projectionMatrix;
        this.camera = camera;
        this.gridDimensions = gridDimensions;

        this.onChange = onChange;

        this.objects = [];
        this.selectedObject = null;
        this.snapEnabled = true;
        this.activeTool = 'move'; //'move' | 'rotate' | 'scale'

        this.mouseX = 999;
        this.mouseY = 999;

        this.dragging = null;

        //cube geometry, unit cube with origin at the corner (reused from the original editor)
        this.cubeVertexBuffer = wgl.createBuffer();
        wgl.bufferData(this.cubeVertexBuffer, wgl.ARRAY_BUFFER, new Float32Array([
            0.0, 0.0,  1.0,  1.0, 0.0,  1.0,  1.0,  1.0,  1.0,  0.0,  1.0,  1.0,
            0.0, 0.0, 0.0,   0.0,  1.0, 0.0,   1.0,  1.0, 0.0,   1.0, 0.0, 0.0,
            0.0,  1.0, 0.0,  0.0,  1.0,  1.0,  1.0,  1.0,  1.0,  1.0,  1.0, 0.0,
            0.0, 0.0, 0.0,   1.0, 0.0, 0.0,   1.0, 0.0,  1.0,   0.0, 0.0,  1.0,
            1.0, 0.0, 0.0,   1.0,  1.0, 0.0,   1.0,  1.0,  1.0,   1.0, 0.0,  1.0,
            0.0, 0.0, 0.0,   0.0, 0.0,  1.0,   0.0,  1.0,  1.0,   0.0,  1.0, 0.0
        ]), wgl.STATIC_DRAW);

        this.cubeIndexBuffer = wgl.createBuffer();
        wgl.bufferData(this.cubeIndexBuffer, wgl.ELEMENT_ARRAY_BUFFER, new Uint16Array([
            0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11,
            12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23
        ]), wgl.STATIC_DRAW);

        this.cubeWireframeVertexBuffer = wgl.createBuffer();
        wgl.bufferData(this.cubeWireframeVertexBuffer, wgl.ARRAY_BUFFER, new Float32Array([
            0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 1.0, 0.0, 0.0, 1.0, 0.0,
            0.0, 0.0, 1.0, 1.0, 0.0, 1.0, 1.0, 1.0, 1.0, 0.0, 1.0, 1.0]), wgl.STATIC_DRAW);

        this.cubeWireframeIndexBuffer = wgl.createBuffer();
        wgl.bufferData(this.cubeWireframeIndexBuffer, wgl.ELEMENT_ARRAY_BUFFER, new Uint16Array([
            0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7
        ]), wgl.STATIC_DRAW);

        //grid planes (same as the original editor)
        this.gridVertexBuffers = [];
        for (var axis = 0; axis < 3; ++axis) {
            this.gridVertexBuffers[axis] = wgl.createBuffer();

            var points;
            if (axis === 0) {
                points = [[0, 0, 0], [0, gridDimensions[1], 0], [0, gridDimensions[1], gridDimensions[2]], [0, 0, gridDimensions[2]]];
            } else if (axis === 1) {
                points = [[0, 0, 0], [gridDimensions[0], 0, 0], [gridDimensions[0], 0, gridDimensions[2]], [0, 0, gridDimensions[2]]];
            } else {
                points = [[0, 0, 0], [gridDimensions[0], 0, 0], [gridDimensions[0], gridDimensions[1], 0], [0, gridDimensions[1], 0]];
            }

            var vertexData = [];
            for (var i = 0; i < 4; ++i) {
                vertexData.push(points[i][0], points[i][1], points[i][2]);
                vertexData.push(points[(i + 1) % 4][0], points[(i + 1) % 4][1], points[(i + 1) % 4][2]);
            }

            wgl.bufferData(this.gridVertexBuffers[axis], wgl.ARRAY_BUFFER, new Float32Array(vertexData), wgl.STATIC_DRAW);
        }

        this.quadVertexBuffer = wgl.createBuffer();
        wgl.bufferData(this.quadVertexBuffer, wgl.ARRAY_BUFFER, new Float32Array([-1.0, -1.0, -1.0, 1.0, 1.0, -1.0, 1.0, 1.0]), wgl.STATIC_DRAW);

        wgl.createProgramsFromFiles({
            backgroundProgram: {
                vertexShader: 'shaders/fullscreen.vert',
                fragmentShader: 'shaders/background_dark.frag'
            },
            gridProgram: {
                vertexShader: 'shaders/grid.vert',
                fragmentShader: 'shaders/darkgrid.frag'
            },
            objectProgram: {
                vertexShader: 'shaders/object.vert',
                fragmentShader: 'shaders/object.frag'
            },
            objectWireframeProgram: {
                vertexShader: 'shaders/objectwireframe.vert',
                fragmentShader: 'shaders/objectwireframe.frag'
            }
        }, (function (programs) {
            for (var programName in programs) {
                this[programName] = programs[programName];
            }
            onLoaded();
        }).bind(this));
    }

    ////////////////////////////////////////////////////////////////////
    // object management

    SandboxEditor.prototype.addObject = function (type) {
        var info = TYPE_INFO[type];

        var center = [
            this.gridDimensions[0] / 2,
            type === 'water' ? this.gridDimensions[1] / 2 : Math.min(DEFAULT_SIZE[1], this.gridDimensions[1] / 2),
            this.gridDimensions[2] / 2
        ];

        var scale;
        if (type === 'water') {
            scale = [10, 10, 10];
        } else {
            scale = DEFAULT_SIZE.slice();
        }

        for (var i = 0; i < 3; ++i) {
            scale[i] = Math.min(scale[i], this.gridDimensions[i]);
        }

        var params = null;
        if (info.hasParams) {
            params = {};
            for (var key in info.defaults) {
                var value = info.defaults[key];
                params[key] = value.slice ? value.slice() : value;
            }
        }

        var existing = this.objects.filter(function (object) { return object.type === type; }).length;
        var name = info.label + (existing > 0 ? ' ' + (existing + 1) : '');

        var object = new SceneObjectBridge(type, name, center, scale, params);
        this.objects.push(object);
        this.selectObject(object);
        this.onChange();
        return object;
    }

    SandboxEditor.prototype.deleteObject = function (object) {
        var index = this.objects.indexOf(object);
        if (index !== -1) {
            this.objects.splice(index, 1);
            if (this.selectedObject === object) {
                this.selectedObject = null;
            }
            this.onChange();
        }
    }

    SandboxEditor.prototype.duplicateSelected = function () {
        if (this.selectedObject === null) return null;

        var source = this.selectedObject;
        var params = null;
        if (source.params !== null) {
            params = {};
            for (var key in source.params) {
                var value = source.params[key];
                params[key] = value.slice ? value.slice() : value;
            }
        }

        var copy = new SceneObjectBridge(source.type, source.name + ' copia', source.position.slice(), source.scale.slice(), params);
        copy.rotation = source.rotation.slice();

        //offset the duplicate so it's visible
        copy.position[1] += 2;
        this.objects.push(copy);
        this.selectObject(copy);
        this.onChange();
        return copy;
    }

    SandboxEditor.prototype.selectObject = function (object) {
        this.selectedObject = object;
        this.onChange();
    }

    SandboxEditor.prototype.clearSelection = function () {
        if (this.selectedObject !== null) {
            this.selectedObject = null;
            this.onChange();
        }
    }

    ////////////////////////////////////////////////////////////////////
    // keyboard / mouse

    SandboxEditor.prototype.onKeyDown = function (event) {
        this.keyPressed = this.keyPressed || [];
        this.keyPressed[event.keyCode] = true;
    }

    SandboxEditor.prototype.onKeyUp = function (event) {
        if (this.keyPressed) this.keyPressed[event.keyCode] = false;
    }

    SandboxEditor.prototype.getMouseRay = function () {
        var fov = 2.0 * Math.atan(1.0 / this.projectionMatrix[5]);

        var viewSpaceMouseRay = [
            this.mouseX * Math.tan(fov / 2.0) * (this.canvas.width / this.canvas.height),
            this.mouseY * Math.tan(fov / 2.0),
            -1.0];

        var inverseViewMatrix = Utilities.invertMatrix([], this.camera.getViewMatrix());
        var mouseRay = Utilities.transformDirectionByMatrix([], viewSpaceMouseRay, inverseViewMatrix);
        Utilities.normalizeVector(mouseRay, mouseRay);

        return {
            origin: this.camera.getPosition(),
            direction: mouseRay
        };
    }

    SandboxEditor.prototype.onMouseMove = function (event) {
        event.preventDefault();

        var position = Utilities.getMousePosition(event, this.canvas);
        var normalizedX = position.x / this.canvas.width;
        var normalizedY = position.y / this.canvas.height;

        this.mouseX = normalizedX * 2.0 - 1.0;
        this.mouseY = (1.0 - normalizedY) * 2.0 - 1.0;

        if (this.dragging !== null) {
            var mouseRay = this.getMouseRay();
            var object = this.dragging.object;
            var axis = this.dragging.axis;
            var grabOffset = this.dragging.grabOffset;

            //intersect the mouse ray with the horizontal plane at the grab height
            var planeY = object.position[1] + grabOffset[1];
            if (mouseRay.direction[1] !== 0) {
                var t = (planeY - mouseRay.origin[1]) / mouseRay.direction[1];

                if (t > 0) {
                    var intersection = Utilities.addVectors([], mouseRay.origin, Utilities.multiplyVectorByScalar([], mouseRay.direction, t));

                    var newPosition = [
                        intersection[0] - grabOffset[0],
                        object.position[1],
                        intersection[2] - grabOffset[2]
                    ];

                    //axis-locked move: shift key constrains to the horizontal axis with the largest drag
                    if (this.keyPressed && this.keyPressed[16]) {
                        var dx = Math.abs(newPosition[0] - this.dragging.startPosition[0]);
                        var dz = Math.abs(newPosition[2] - this.dragging.startPosition[2]);
                        if (dx > dz) {
                            newPosition[2] = this.dragging.startPosition[2];
                        } else {
                            newPosition[0] = this.dragging.startPosition[0];
                        }
                    }

                    if (this.snapEnabled) {
                        newPosition[0] = quantize(newPosition[0], 1.0);
                        newPosition[2] = quantize(newPosition[2], 1.0);
                    }

                    //clamp inside the grid
                    var aabb = computeAABB({
                        position: newPosition,
                        rotation: object.rotation,
                        scale: object.scale
                    });

                    for (var i = 0; i < 3; ++i) {
                        var halfExtent = (aabb.max[i] - aabb.min[i]) / 2;
                        var maxCenter = this.gridDimensions[i] - halfExtent;
                        newPosition[i] = Math.max(halfExtent, Math.min(newPosition[i], maxCenter));
                    }

                    object.position = newPosition;
                    this.onChange();
                }
            }
        }

        this.camera.onMouseMove(event);
    }

    SandboxEditor.prototype.onMouseDown = function (event) {
        event.preventDefault();

        this.onMouseMove(event);

        if (this.keyPressed && this.keyPressed[32]) { //space held = camera mode
            this.camera.onMouseDown(event);
            return;
        }

        var mouseRay = this.getMouseRay();

        //pick: closest object hit by the ray
        var bestT = Infinity;
        var bestObject = null;
        for (var i = 0; i < this.objects.length; ++i) {
            var object = this.objects[i];
            var aabb = computeAABB(object);
            var t = rayAABBIntersection(mouseRay.origin, mouseRay.direction, aabb);

            if (t !== null && t < bestT) {
                bestT = t;
                bestObject = object;
            }
        }

        if (bestObject !== null) {
            this.selectObject(bestObject);

            if (this.activeTool === 'move') {
                //grab offset between the object center and the hit point on the object's mid plane
                var planeY = bestObject.position[1];
                var t = mouseRay.direction[1] !== 0 ? (planeY - mouseRay.origin[1]) / mouseRay.direction[1] : 0;

                if (t > 0) {
                    var hit = Utilities.addVectors([], mouseRay.origin, Utilities.multiplyVectorByScalar([], mouseRay.direction, t));

                    this.dragging = {
                        object: bestObject,
                        axis: 1,
                        startPosition: bestObject.position.slice(),
                        grabOffset: [
                            hit[0] - bestObject.position[0],
                            0,
                            hit[2] - bestObject.position[2]
                        ]
                    };
                }
            }
        } else {
            this.clearSelection();
            this.camera.onMouseDown(event);
        }
    }

    SandboxEditor.prototype.onMouseUp = function (event) {
        event.preventDefault();

        this.dragging = null;
        this.camera.onMouseUp(event);
    }

    SandboxEditor.prototype.isDragging = function () {
        return this.dragging !== null;
    }

    ////////////////////////////////////////////////////////////////////
    // draw

    SandboxEditor.prototype.draw = function () {
        var wgl = this.wgl;

        wgl.clear(
            wgl.createClearState().bindFramebuffer(null).clearColor(0.05, 0.055, 0.07, 1.0),
            wgl.COLOR_BUFFER_BIT | wgl.DEPTH_BUFFER_BIT);

        //background
        var backgroundDrawState = wgl.createDrawState()
            .bindFramebuffer(null)
            .viewport(0, 0, this.canvas.width, this.canvas.height)
            .useProgram(this.backgroundProgram)
            .vertexAttribPointer(this.quadVertexBuffer, this.backgroundProgram.getAttribLocation('a_position'), 2, wgl.FLOAT, wgl.FALSE, 0, 0);

        wgl.drawArrays(backgroundDrawState, wgl.TRIANGLE_STRIP, 0, 4);

        //grid
        for (var axis = 0; axis < 3; ++axis) {
            for (var side = 0; side <= 1; ++side) {
                var cameraPosition = this.camera.getPosition();

                var planePosition = [this.gridDimensions[0] / 2, this.gridDimensions[1] / 2, this.gridDimensions[2] / 2];
                planePosition[axis] = side === 0 ? 0 : this.gridDimensions[axis];

                var cameraDirection = Utilities.subtractVectors([], planePosition, cameraPosition);

                var gridDrawState = wgl.createDrawState()
                    .bindFramebuffer(null)
                    .viewport(0, 0, this.canvas.width, this.canvas.height)
                    .useProgram(this.gridProgram)
                    .vertexAttribPointer(this.gridVertexBuffers[axis], this.gridProgram.getAttribLocation('a_vertexPosition'), 3, wgl.FLOAT, wgl.FALSE, 0, 0)
                    .uniformMatrix4fv('u_projectionMatrix', false, this.projectionMatrix)
                    .uniformMatrix4fv('u_viewMatrix', false, this.camera.getViewMatrix());

                var translation = [0, 0, 0];
                translation[axis] = side * this.gridDimensions[axis];
                gridDrawState.uniform3f('u_translation', translation[0], translation[1], translation[2]);

                if (side === 0 && cameraDirection[axis] <= 0 || side === 1 && cameraDirection[axis] >= 0) {
                    wgl.drawArrays(gridDrawState, wgl.LINES, 0, 8);
                }
            }
        }

        //object fills (semi-transparent, depth-sorted roughly by distance to camera)
        var cameraPosition = this.camera.getPosition();

        var sortedObjects = this.objects.slice().sort(function (a, b) {
            var da = (a.position[0] - cameraPosition[0]) * (a.position[0] - cameraPosition[0]) +
                     (a.position[1] - cameraPosition[1]) * (a.position[1] - cameraPosition[1]) +
                     (a.position[2] - cameraPosition[2]) * (a.position[2] - cameraPosition[2]);
            var db = (b.position[0] - cameraPosition[0]) * (b.position[0] - cameraPosition[0]) +
                     (b.position[1] - cameraPosition[1]) * (b.position[1] - cameraPosition[1]) +
                     (b.position[2] - cameraPosition[2]) * (b.position[2] - cameraPosition[2]);
            return db - da; //far first
        });

        var objectDrawState = wgl.createDrawState()
            .bindFramebuffer(null)
            .viewport(0, 0, this.canvas.width, this.canvas.height)
            .enable(wgl.DEPTH_TEST)
            .enable(wgl.BLEND)
            .blendFunc(wgl.SRC_ALPHA, wgl.ONE_MINUS_SRC_ALPHA)
            .useProgram(this.objectProgram)
            .vertexAttribPointer(this.cubeVertexBuffer, this.objectProgram.getAttribLocation('a_cubeVertexPosition'), 3, wgl.FLOAT, wgl.FALSE, 0, 0)
            .bindIndexBuffer(this.cubeIndexBuffer)
            .uniformMatrix4fv('u_projectionMatrix', false, this.projectionMatrix)
            .uniformMatrix4fv('u_viewMatrix', false, this.camera.getViewMatrix());

        var rotationMatrix = new Float32Array(9);

        for (var i = 0; i < sortedObjects.length; ++i) {
            var object = sortedObjects[i];
            var info = TYPE_INFO[object.type];

            makeRotationMatrix(rotationMatrix, object.rotation);

            var isSelected = object === this.selectedObject;
            var fillColor = info.color;
            var fillAlpha = isSelected ? info.fill + 0.2 : info.fill;

            objectDrawState.uniformMatrix3fv('u_rotation', false, rotationMatrix);
            objectDrawState.uniform3f('u_position', object.position[0], object.position[1], object.position[2]);
            objectDrawState.uniform3f('u_scale', object.scale[0], object.scale[1], object.scale[2]);
            objectDrawState.uniform4f('u_color', fillColor[0], fillColor[1], fillColor[2], fillAlpha);

            wgl.drawElements(objectDrawState, wgl.TRIANGLES, 36, wgl.UNSIGNED_SHORT);
        }

        //wireframes: type color for all, selection color + thicker presence for selected
        var wireframeDrawState = wgl.createDrawState()
            .bindFramebuffer(null)
            .viewport(0, 0, this.canvas.width, this.canvas.height)
            .enable(wgl.DEPTH_TEST)
            .useProgram(this.objectWireframeProgram)
            .vertexAttribPointer(this.cubeWireframeVertexBuffer, this.objectWireframeProgram.getAttribLocation('a_cubeVertexPosition'), 3, wgl.FLOAT, wgl.FALSE, 0, 0)
            .bindIndexBuffer(this.cubeWireframeIndexBuffer)
            .uniformMatrix4fv('u_projectionMatrix', false, this.projectionMatrix)
            .uniformMatrix4fv('u_viewMatrix', false, this.camera.getViewMatrix());

        for (var i = 0; i < this.objects.length; ++i) {
            var object = this.objects[i];
            var info = TYPE_INFO[object.type];
            var isSelected = object === this.selectedObject;

            makeRotationMatrix(rotationMatrix, object.rotation);

            wireframeDrawState.uniformMatrix3fv('u_rotation', false, rotationMatrix);
            wireframeDrawState.uniform3f('u_position', object.position[0], object.position[1], object.position[2]);
            wireframeDrawState.uniform3f('u_scale', object.scale[0], object.scale[1], object.scale[2]);

            var wireColor = isSelected ? SELECT_COLOR : info.color;
            wireframeDrawState.uniform3f('u_color', wireColor[0], wireColor[1], wireColor[2]);

            wgl.drawElements(wireframeDrawState, wgl.LINES, 24, wgl.UNSIGNED_SHORT);
        }
    }

    //expose type metadata for the UI
    SandboxEditor.prototype.getTypeInfo = function (type) {
        return TYPE_INFO[type];
    }

    SandboxEditor.prototype.getSelectedInfo = function () {
        if (this.selectedObject === null) return null;

        return {
            object: this.selectedObject,
            info: TYPE_INFO[this.selectedObject.type]
        };
    }

    //serialization (for future persistence)
    SandboxEditor.prototype.serialize = function () {
        return this.objects.map(function (object) {
            return {
                type: object.type,
                name: object.name,
                position: object.position.slice(),
                rotation: object.rotation.slice(),
                scale: object.scale.slice(),
                params: object.params
            };
        });
    }

    SandboxEditor.prototype.deserialize = function (data) {
        this.objects.length = 0;
        this.selectedObject = null;

        for (var i = 0; i < data.length; ++i) {
            var entry = data[i];
            var object = new SceneObjectBridge(entry.type, entry.name, entry.position.slice(), entry.scale.slice(), entry.params);
            object.rotation = entry.rotation.slice();
            this.objects.push(object);
        }

        this.onChange();
    }

    //thin alias so the module owns its object type without leaking globals
    function SceneObjectBridge (type, name, position, scale, params) {
        this.type = type;
        this.name = name;
        this.position = position;
        this.rotation = [0, 0, 0];
        this.scale = scale;
        this.params = params;
        this.id = SceneObjectBridge._nextId++;
    }

    SceneObjectBridge._nextId = 1;

    return {
        SandboxEditor: SandboxEditor,
        ObjectType: ObjectType,
        TYPE_INFO: TYPE_INFO
    };
}());
