export default function handler(_request,response){
  response.status(503).json({
    error:'Checkout gateway is being connected; no charge was attempted.'
  });
}
