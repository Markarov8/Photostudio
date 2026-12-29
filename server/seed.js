// All names and events are fictional. This module is only used on first demo launch.
export function seed({createUser,createTask,createClass,today}) {
  const events = createClass({id:'50d45372-8c5b-4d1d-bb3c-64c351377e28', name:'События', color:'#3c82ed'})
  const sport = createClass({id:'47f54aa2-9f7c-4e41-911f-7dfe5cbabe58', name:'Спорт', color:'#1d9e78'})
  const portraits = createClass({id:'c11225b8-7340-4abe-ace3-a7a006a805e1', name:'Портреты', color:'#8c63d4'})
  createUser({name:'Анна Орлова', login:'anna', director:true})
  const ilya = createUser({name:'Илья Смирнов', login:'ilya', photo:true})
  const maria = createUser({name:'Мария Волкова', login:'maria', photo:true})
  const alex = createUser({name:'Алексей Белов', login:'alex', video:true})
  const dan = createUser({name:'Даниил Ким', login:'dan', video:true,photo:true})
  const day = offset => new Date(Date.parse(today)+offset*86400000).toISOString().slice(0,10)
  function shoot(title,offset,time,location,extra={}) {
    createTask({title,date:day(offset),time,location,customer:'Елена Власова',contact:'press@example.org',
      photo:true, video:false, notes:'',createdBy:1,...extra})
  }
  shoot('День открытых дверей',0,'14:00','Главный корпус, актовый зал',{
    classId:events,video:true,cover:'campus',notes:'Общие планы зала, выступления спикеров и общение с абитуриентами.'})
  shoot('Интервью с ректором',1,'11:00','',{photo:false,video:true,source:'request',createdBy:null})
  shoot('Портреты преподавателей',3,'12:30','Фотостудия, каб. 204',{classId:portraits})
  shoot('Съёмка на документы',0,'10:00','Фотостудия, каб. 204',{classId:portraits,photoId:maria})
  shoot('Финал по баскетболу',1,'16:30','Спортивный комплекс',{classId:sport,cover:'sport',photoId:ilya,video:true,videoId:alex})
  shoot('Научная конференция',4,'09:30','Конференц-зал, 3 этаж',{classId:events,photoId:dan,endDate:day(5),endTime:'16:00'})
  shoot('Студенческая весна',-1,'18:00','Дворец культуры',{classId:events,cover:'stage',photoId:ilya,videoId:dan,video:true,status:'processing'})
  shoot('Заседание учёного совета',-2,'12:00','Зал заседаний, корп. 1',{photoId:maria,status:'processing'})
  shoot('Встреча выпускников',-6,'14:00','Главный корпус',{cover:'lecture',status:'done',photoId:dan,video:true,videoId:alex})
  shoot('Мастер-класс по дизайну',-12,'12:00','Аудитория 216',{cover:'conference',status:'done',photoId:ilya})
  shoot('Фотосессия для каталога',-18,'10:30','Фотостудия',{cover:'studio',status:'done',photoId:maria})
}
