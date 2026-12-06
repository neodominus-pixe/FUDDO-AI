import type { Dish } from './types'

// Sample dishes for the studio until the chat, image and 3D routes exist (phases 3 and 4). They cover every state
// the UI has to show: an image waiting for approval, a model being built, a finished and approved model, a failure.
// The images and models are the landing page's own renders.

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()

export const SAMPLE_DISHES: Dish[] = [
  {
    id: 'sample-burger',
    title: 'Classic cheeseburger',
    updatedAt: hoursAgo(0.2),
    messages: [
      { id: 'm1', sender: 'chef', text: 'A beef burger with cheddar and lettuce', createdAt: hoursAgo(1) },
      { id: 'm2', sender: 'assistant', text: 'Here is the dish image. Approve it to build the 3D model.', versionId: 'burger-v1', createdAt: hoursAgo(0.9) },
      { id: 'm3', sender: 'chef', text: 'Add more cheese', createdAt: hoursAgo(0.3) },
      { id: 'm4', sender: 'assistant', text: 'Here is the updated dish image.', versionId: 'burger-v2', createdAt: hoursAgo(0.2) },
    ],
    versions: [
      {
        id: 'burger-v1', number: 1, parentId: null, prompt: 'A beef burger with cheddar and lettuce', status: 'ready',
        image: '/hero/classic-centred.png', model: '/hero/classic-centred.gltf', error: null, transform: {}, approvedAt: null,
      },
      {
        id: 'burger-v2', number: 2, parentId: 'burger-v1', prompt: 'Add more cheese', status: 'image_ready',
        image: '/hero/garden-scatter.png', model: null, error: null, transform: {}, approvedAt: null,
      },
    ],
  },
  {
    id: 'sample-pizza',
    title: 'Margherita pizza',
    updatedAt: hoursAgo(0.5),
    messages: [
      { id: 'p1', sender: 'chef', text: 'Neapolitan margherita, charred crust, fresh basil', createdAt: hoursAgo(0.7) },
      { id: 'p2', sender: 'assistant', text: 'Here is the dish image. Building the 3D model now.', versionId: 'pizza-v1', createdAt: hoursAgo(0.6) },
    ],
    versions: [
      {
        id: 'pizza-v1', number: 1, parentId: null, prompt: 'Neapolitan margherita', status: 'generating',
        image: '/hero/classic-centred.png', model: null, error: null, transform: {}, approvedAt: null,
      },
    ],
  },
  {
    id: 'sample-salad',
    title: 'Caesar salad',
    updatedAt: hoursAgo(30),
    messages: [
      { id: 's1', sender: 'chef', text: 'Caesar salad with shaved parmesan and croutons', createdAt: hoursAgo(31) },
      { id: 's2', sender: 'assistant', text: 'Here is the dish image. Approve it to build the 3D model.', versionId: 'salad-v1', createdAt: hoursAgo(30.9) },
    ],
    versions: [
      {
        id: 'salad-v1', number: 1, parentId: null, prompt: 'Caesar salad', status: 'ready',
        image: '/hero/garden-scatter.png', model: '/hero/garden-scatter.gltf', error: null, transform: { rotation: 30 }, approvedAt: hoursAgo(30),
      },
    ],
  },
  {
    id: 'sample-fondant',
    title: 'Chocolate fondant',
    updatedAt: hoursAgo(50),
    messages: [
      { id: 'f1', sender: 'chef', text: 'Chocolate fondant with vanilla ice cream', createdAt: hoursAgo(51) },
      { id: 'f2', sender: 'assistant', text: 'Here is the dish image. Approve it to build the 3D model.', versionId: 'fondant-v1', createdAt: hoursAgo(50.9) },
    ],
    versions: [
      {
        id: 'fondant-v1', number: 1, parentId: null, prompt: 'Chocolate fondant', status: 'failed',
        image: '/hero/classic-centred.png', model: null, error: 'The 3D service could not build this model.', transform: {}, approvedAt: null,
      },
    ],
  },
]
