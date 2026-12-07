const PANEL_WIDTH = 304;
const DEFAULT_COUNT = 6;
const DEFAULT_RADIUS = 158.1;
const MAX_COUNT = 48;
const MIN_RADIUS = 30;
const MAX_RADIUS = 2000;
const MAX_GAP = 2000;
const STATE_KEY = 'radial-repeat-3d-state-v1';
const SLOT_KEY = 'radial-repeat-3d-slot';
const SPIN_KEY = 'radial-repeat-3d-spin-v1';
const COMMAND = 'open-ring-controls';
const relaunch = {
    [COMMAND]: 'Open ring controls'
};
const defaultAngles = {
    rotateX: 0,
    rotateY: 0,
    rotateZ: 0
};
const defaultSpin = {
    axis: 'Y',
    direction: 'forward',
    duration: 4
};
function card(node) {
    return node.type === 'FRAME' || node.type === 'COMPONENT' || node.type === 'INSTANCE' || node.type === 'RECTANGLE' || node.type === 'GROUP' || node.type === 'ELLIPSE' || node.type === 'VECTOR';
}
function rootFor(node) {
    let parent = node ?? null;
    while(parent && parent.type !== 'PAGE'){
        if (parent.type === 'FRAME' && parent.getPluginData(STATE_KEY)) return parent;
        parent = parent.parent;
    }
    return null;
}
function findSources(selection) {
    const selected = selection[0];
    if (selection.length === 1 && selected.type === 'TRANSFORM_GROUP') {
        return selected.children.filter(card);
    }
    if (selection.length === 1 && selected.type === 'GROUP' && selected.children.length > 1 && selected.children.every((node)=>node.type === 'FRAME' && /^Slot \d+$/i.test(node.name))) {
        return selected.children.filter(card);
    }
    return selection.length && selection.every(card) ? selection.filter(card) : [];
}
function pose(rotateX = 0, rotateY = 0, translateZ = 0) {
    return {
        type: 'FIXED_ORDER',
        rotateX,
        rotateY,
        rotateZ: 0,
        translateZ,
        backfaceVisible: true,
        visible: true
    };
}
function asSpatial(node) {
    const frame = node;
    if (frame.transform3d === undefined) {
        throw new Error('3D transforms are unavailable in this Figma editor.');
    }
    return frame;
}
function frameIn(name, parent) {
    const frame = figma.createFrame();
    frame.name = name;
    frame.fills = [];
    frame.clipsContent = false;
    if (parent) parent.appendChild(frame);
    frame.x = 0;
    frame.y = 0;
    return frame;
}
function centerSlotArtwork(slot) {
    const artwork = slot.children[0];
    if (!artwork || slot.children.length !== 1) return;
    artwork.x = (slot.width - artwork.width) / 2;
    artwork.y = (slot.height - artwork.height) / 2;
}
const numberLayerName = /^(?:card[\s_-]+)?(?:number|index)$|^رقم(?: البطاقة)?$/i;
const numberText = /^(\s*)([0-9]+|[\u0660-\u0669]+|[\u06F0-\u06F9]+)\s*$/;
function cardNumber(card) {
    if (!('findAllWithCriteria' in card)) return null;
    const candidates = [];
    for (const node of card.findAllWithCriteria({
        types: [
            'TEXT'
        ]
    })){
        const match = numberText.exec(node.characters);
        if (node.visible && match) candidates.push({
            node,
            start: match[1].length,
            digits: match[2]
        });
    }
    const labeled = candidates.filter(({ node })=>numberLayerName.test(node.name.trim()));
    const choice = labeled.length ? labeled : candidates;
    return choice.length === 1 ? choice[0] : null;
}
function formatCardNumber(digits, index) {
    const number = String(index + 1).padStart(digits.length, '0');
    const first = digits.charCodeAt(0);
    const zero = first >= 0x06f0 ? 0x06f0 : first >= 0x0660 ? 0x0660 : 0x0030;
    return number.replace(/[0-9]/g, (digit)=>String.fromCharCode(zero + Number(digit)));
}
function loadNumberFonts(number, loads) {
    const { node } = number;
    if (node.hasMissingFont || node.boundVariables?.characters) return Promise.resolve(false);
    const fonts = node.getRangeAllFontNames(0, node.characters.length);
    return Promise.all(fonts.map((font)=>{
        const key = JSON.stringify(font);
        let load = loads.get(key);
        if (!load) {
            load = figma.loadFontAsync(font);
            loads.set(key, load);
        }
        return load;
    })).then(()=>true, ()=>false);
}
function setCardNumber(artwork, index) {
    const number = cardNumber(artwork);
    if (!number) return false;
    const { node, start, digits } = number;
    const replacement = formatCardNumber(digits, index);
    if (replacement === digits) return true;
    const centeredInFrame = artwork.type === 'FRAME' && artwork.layoutMode === 'NONE' && node.parent === artwork && node.rotation === 0 && node.textAutoResize === 'WIDTH_AND_HEIGHT' && node.textAlignHorizontal === 'CENTER';
    const center = node.x + node.width / 2;
    let inserted = false;
    try {
        node.insertCharacters(start, replacement, 'AFTER');
        inserted = true;
        node.deleteCharacters(start + replacement.length, start + replacement.length + digits.length);
    } catch  {
        if (inserted) node.deleteCharacters(start, start + replacement.length);
        return false;
    }
    if (centeredInFrame) node.x = center - node.width / 2;
    return true;
}
function makeSlot(parent, source, index, numberReady) {
    const slot = frameIn('Slot ' + (index + 1), parent);
    try {
        slot.setPluginData(SLOT_KEY, String(index));
        const artwork = source.type === 'COMPONENT' ? source.createInstance() : source.clone();
        slot.appendChild(artwork);
        artwork.rotation = 0;
        const spatialArt = artwork;
        if (spatialArt.transform3d && spatialArt.transform3d.type !== 'NONE') spatialArt.transform3d = {
            type: 'NONE'
        };
        const numbered = numberReady && setCardNumber(artwork, index);
        slot.resizeWithoutConstraints(Math.max(1, artwork.width), Math.max(1, artwork.height));
        centerSlotArtwork(slot);
        return {
            slot,
            numbered
        };
    } catch (error) {
        slot.remove();
        throw error;
    }
}
function savedValues(root) {
    const parsed = JSON.parse(root.getPluginData(STATE_KEY));
    const { tilt, ring } = rig(root);
    const t = tilt.transform3d;
    const r = ring.transform3d;
    const degrees = (value)=>Math.round(value * 100) / 100;
    return {
        count: parsed.count,
        radius: parsed.radius,
        gap: parsed.gap ?? 0,
        gapUnit: parsed.gapUnit ?? 'px',
        rotateX: t.type === 'FIXED_ORDER' ? degrees(t.rotateX) : 0,
        rotateY: r.type === 'FIXED_ORDER' ? degrees(r.rotateY) : 0,
        rotateZ: r.type === 'FIXED_ORDER' ? degrees(r.rotateZ) : 0
    };
}
function rig(root) {
    const tilt = root.children[0];
    const layer = tilt?.type === 'FRAME' ? tilt.children[0] : undefined;
    const spin = layer?.type === 'FRAME' && layer.getPluginData(SPIN_KEY) ? asSpatial(layer) : null;
    const ring = spin ? spin.children[0] : layer;
    if (tilt?.type !== 'FRAME' || ring?.type !== 'FRAME') {
        throw new Error('Select a ring created with Radial Repeat 3D.');
    }
    return {
        scene: asSpatial(root),
        tilt: asSpatial(tilt),
        ring: asSpatial(ring),
        spin
    };
}
async function layOut(root, values, newSources = []) {
    const { scene, tilt, ring, spin } = rig(root);
    const slots = ring.children.filter((node)=>node.type === 'FRAME' && node.getPluginData(SLOT_KEY) !== '');
    const slotsByIndex = new Map(slots.map((slot)=>[
            Number(slot.getPluginData(SLOT_KEY)),
            slot
        ]));
    const originals = newSources.length ? newSources : slots.map((slot)=>slot.children[0]).filter(card);
    if (!originals.length) throw new Error('The ring needs at least one card.');
    const capacity = Math.max(values.count, newSources.length);
    const missing = new Map();
    for(let index = 0; index < capacity; index++){
        if (!slotsByIndex.has(index)) missing.set(index, originals[index % originals.length]);
    }
    const page = figma.currentPage;
    const selection = page.selection.map((node)=>node.id);
    const fontLoads = new Map();
    const sourceNumbers = new Map();
    await Promise.all(Array.from(new Set(missing.values()), async (source)=>{
        const number = cardNumber(source);
        if (number) sourceNumbers.set(source, await loadNumberFonts(number, fontLoads));
    }));
    if (root.removed || figma.currentPage !== page || selection.length !== page.selection.length || selection.some((id, i)=>page.selection[i].id !== id)) {
        throw new Error('The selection changed. Apply the settings to the current selection.');
    }
    const created = [];
    let skippedNumbers = 0;
    let maxWidth;
    let maxHeight;
    let gapPixels;
    try {
        for (const [index, source] of missing){
            const { slot, numbered } = makeSlot(ring, source, index, sourceNumbers.get(source) === true);
            created.push(slot);
            slotsByIndex.set(index, slot);
            if (index < values.count && sourceNumbers.has(source) && !numbered) skippedNumbers++;
        }
        const active = Array.from({
            length: values.count
        }, (_, index)=>slotsByIndex.get(index));
        maxWidth = Math.max(...active.map((slot)=>slot.width));
        maxHeight = Math.max(...active.map((slot)=>slot.height));
        gapPixels = values.gapUnit === 'units' ? values.gap * maxWidth : values.gap;
        if (!Number.isFinite(gapPixels) || gapPixels > MAX_GAP) {
            throw new Error('Set a gap of 2,000 pixels or less.');
        }
    } catch (error) {
        for (const slot of created)slot.remove();
        throw error;
    }
    const actualRadius = values.radius + gapPixels / (2 * Math.sin(Math.PI / values.count));
    const active = Array.from({
        length: values.count
    }, (_, index)=>slotsByIndex.get(index));
    for (const [index, slot] of slotsByIndex)slot.visible = index < values.count;
    const width = Math.ceil(2.6 * actualRadius + 1.4 * maxWidth + 60);
    const height = Math.ceil(1.15 * actualRadius + 1.4 * maxHeight + 48);
    const distance = Math.max(900, Math.ceil(4 * actualRadius + 2 * maxWidth));
    if (!newSources.length && scene.parent?.type === 'PAGE') {
        scene.x += (scene.width - width) / 2;
        scene.y += (scene.height - height) / 2;
    }
    for (const frame of [
        scene,
        tilt,
        ring
    ])frame.resizeWithoutConstraints(width, height);
    if (spin) spin.resizeWithoutConstraints(width, height);
    tilt.x = 0;
    tilt.y = 0;
    ring.x = 0;
    ring.y = 0;
    scene.scene3d = {
        perspective: distance,
        preserve3d: false,
        visible: true
    };
    tilt.scene3d = {
        perspective: -1,
        preserve3d: true,
        visible: true
    };
    ring.scene3d = {
        perspective: -1,
        preserve3d: true,
        visible: true
    };
    tilt.transform3d = pose(values.rotateX);
    ring.transform3d = {
        ...pose(0, values.rotateY),
        rotateZ: values.rotateZ
    };
    active.forEach((slot, i)=>{
        centerSlotArtwork(slot);
        const degrees = i * 360 / values.count;
        const radians = degrees * Math.PI / 180;
        slot.x = (width - slot.width) / 2 + actualRadius * Math.sin(radians);
        slot.y = (height - slot.height) / 2;
        asSpatial(slot).transform3d = pose(0, degrees, actualRadius * Math.cos(radians));
    });
    root.setPluginData(STATE_KEY, JSON.stringify(values));
    return {
        overlap: 2 * actualRadius * Math.tan(Math.PI / values.count) < maxWidth,
        actualRadius,
        gapPixels,
        skippedNumbers
    };
}
async function createRing(sources, values, anchor) {
    const bounds = anchor?.absoluteBoundingBox;
    const center = figma.viewport.center;
    const root = frameIn('Radial Repeat 3D');
    try {
        asSpatial(root);
        const tilt = asSpatial(frameIn('Tilt / Rotate X', root));
        asSpatial(frameIn('Ring / Rotate Y', tilt));
        const result = await layOut(root, values, sources);
        root.x = bounds ? Math.round(bounds.x + bounds.width + 80) : Math.round(center.x - root.width / 2);
        root.y = bounds ? Math.round(bounds.y) : Math.round(center.y - root.height / 2);
        root.setRelaunchData(relaunch);
        figma.currentPage.selection = [
            root
        ];
        figma.viewport.scrollAndZoomIntoView([
            root
        ]);
        return result;
    } catch (error) {
        if (!root.removed) root.remove();
        throw error;
    }
}
function spinField(axis) {
    return {
        type: 'PROPERTY',
        name: 'TRANSFORM_3D_ROTATION_' + axis
    };
}
function addSpin(root, settings) {
    const { tilt, ring, spin: existingSpin } = rig(root);
    if (typeof ring.applyManualKeyframeTrack !== 'function' || ring.manualKeyframeTracks === undefined) {
        throw new Error('Figma Motion keyframes are unavailable in this editor.');
    }
    const layer = existingSpin ?? asSpatial(frameIn('3D Spin', tilt));
    try {
        if (!existingSpin) {
            layer.resizeWithoutConstraints(ring.width, ring.height);
            layer.scene3d = {
                perspective: -1,
                preserve3d: true,
                visible: true
            };
            layer.transform3d = pose();
        }
        const previous = existingSpin ? JSON.parse(layer.getPluginData(SPIN_KEY)) : null;
        const property = 'TRANSFORM_3D_ROTATION_' + settings.axis;
        const track = layer.manualKeyframeTracks?.[property];
        const angle = settings.direction === 'reverse' ? -45 : 45;
        const keyframes = Array.from({
            length: 9
        }, (_, i)=>({
                ...track?.keyframes[i]?.id ? {
                    id: track.keyframes[i].id
                } : {},
                timelinePosition: settings.duration * i / 8,
                value: {
                    type: 'FLOAT',
                    value: i * angle
                },
                easing: {
                    type: 'LINEAR'
                }
            }));
        layer.applyManualKeyframeTrack(spinField(settings.axis), {
            ...track ? {
                id: track.id,
                baseValue: track.baseValue
            } : {},
            keyframes
        });
        const timeline = layer.timelines[0];
        if (timeline && timeline.duration < settings.duration) layer.setTimelineDuration(timeline.id, settings.duration);
        if (previous && previous.axis !== settings.axis) layer.removeManualKeyframeTrack(spinField(previous.axis));
        if (!existingSpin) {
            layer.appendChild(ring);
            ring.x = 0;
            ring.y = 0;
        }
        layer.setPluginData(SPIN_KEY, JSON.stringify(settings));
    } catch (error) {
        if (!existingSpin && ring.parent !== layer) layer.remove();
        throw error;
    }
}
function reportSelection() {
    const selection = figma.currentPage.selection;
    const root = selection.length === 1 ? rootFor(selection[0]) : null;
    if (root) {
        const { ring, spin } = rig(root);
        const unitWidth = Math.max(1, ...ring.children.filter((node)=>node.visible && node.getPluginData(SLOT_KEY) !== '').map((node)=>node.width));
        const motion = spin ? JSON.parse(spin.getPluginData(SPIN_KEY)) : defaultSpin;
        figma.ui.postMessage({
            type: 'selection',
            mode: 'update',
            ringId: root.id,
            values: savedValues(root),
            unitWidth,
            motion,
            hasSpin: Boolean(spin),
            text: 'Changes apply to the selected ring.'
        });
        return;
    }
    const sources = findSources(selection);
    const repeat = selection.length === 1 && selection[0].type === 'TRANSFORM_GROUP' ? selection[0] : null;
    const count = repeat?.transformModifiers.find((item)=>item.type === 'REPEAT' && item.repeatType === 'RADIAL')?.count;
    figma.ui.postMessage({
        type: 'selection',
        mode: sources.length ? 'create' : 'idle',
        values: {
            count: count && count >= 3 && count <= MAX_COUNT ? count : DEFAULT_COUNT,
            radius: DEFAULT_RADIUS,
            gap: 0,
            gapUnit: 'px',
            ...defaultAngles
        },
        motion: defaultSpin,
        hasSpin: false,
        unitWidth: Math.max(1, ...sources.map((node)=>node.width)),
        text: sources.length ? 'Create a 3D ring from the selected cards.' : 'Select one or more cards or a Radial Repeat group.'
    });
}
figma.showUI(__html__, {
    width: PANEL_WIDTH,
    height: 420,
    themeColors: true
});
figma.root.setRelaunchData(relaunch);
figma.on('selectionchange', reportSelection);
figma.ui.onmessage = async (message)=>{
    if (message.type === 'ready') {
        reportSelection();
        return;
    }
    if (message.type === 'resize') {
        if (Number.isFinite(message.height)) figma.ui.resize(PANEL_WIDTH, Math.max(180, Math.min(680, Math.round(message.height))));
        return;
    }
    if (message.type !== 'apply' && message.type !== 'spin') return;
    try {
        if (message.type === 'spin') {
            if (message.axis !== 'X' && message.axis !== 'Y' && message.axis !== 'Z' || message.direction !== 'forward' && message.direction !== 'reverse' || !Number.isFinite(message.duration) || message.duration < 0.5 || message.duration > 30) {
                throw new Error('Choose a spin axis and direction, and enter a duration from 0.5 to 30 seconds.');
            }
            const selection = figma.currentPage.selection;
            const root = selection.length === 1 ? rootFor(selection[0]) : null;
            if (!root) throw new Error('Select a generated ring before adding motion.');
            addSpin(root, {
                axis: message.axis,
                direction: message.direction,
                duration: message.duration
            });
            reportSelection();
            figma.ui.postMessage({
                type: 'result',
                text: message.axis + '-axis spin applied. Play it in Figma Motion.'
            });
            return;
        }
        const values = {
            count: message.count,
            radius: message.radius,
            gap: message.gap,
            gapUnit: message.gapUnit,
            rotateX: message.rotateX,
            rotateY: message.rotateY,
            rotateZ: message.rotateZ
        };
        if (![
            values.rotateX,
            values.rotateY,
            values.rotateZ
        ].every((value)=>Number.isFinite(value) && Math.abs(value) <= 360)) {
            throw new Error('Enter rotation angles between −360° and 360°.');
        }
        if (!Number.isInteger(values.count) || values.count < 3 || values.count > MAX_COUNT || !Number.isFinite(values.radius) || values.radius < MIN_RADIUS || values.radius > MAX_RADIUS) {
            throw new Error('Enter a count from 3 to 48 and a radius from 30 to 2,000 px.');
        }
        if (!Number.isFinite(values.gap) || values.gap < 0 || values.gap > MAX_GAP || values.gapUnit !== 'px' && values.gapUnit !== 'units') {
            throw new Error('Enter a gap of zero or more, and select Pixels or Units.');
        }
        const selection = figma.currentPage.selection;
        const root = selection.length === 1 ? rootFor(selection[0]) : null;
        if (message.ringId && root?.id !== message.ringId) {
            throw new Error('The selected ring changed. Apply the new settings to the current selection.');
        }
        const sources = root ? [] : findSources(selection);
        if (!root && !sources.length) throw new Error('Select a card or a Radial Repeat group first.');
        if (sources.length > MAX_COUNT) throw new Error('Select 48 cards or fewer.');
        const layout = root ? await layOut(root, values) : await createRing(sources, values, selection[0]);
        reportSelection();
        const pixels = Math.round(layout.gapPixels * 100) / 100;
        const actual = Math.round(layout.actualRadius * 100) / 100;
        const status = layout.overlap ? 'Cards may overlap. Increase Gap for more room.' : 'Added gap ' + pixels + ' px · Actual radius ' + actual + ' px.';
        const note = layout.skippedNumbers ? ' Some card numbers could not be edited.' : '';
        figma.ui.postMessage({
            type: 'result',
            text: status + note
        });
    } catch (error) {
        figma.ui.postMessage({
            type: 'result',
            text: error instanceof Error ? error.message : 'Could not arrange the cards.'
        });
    }
};
